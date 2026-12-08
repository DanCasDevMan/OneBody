using System.Collections.Concurrent;

namespace OneBody.Server.Game;

public sealed class RoomRegistry(TimeProvider clock)
{
    // No 0/O or 1/I, so codes read cleanly off a TV across the room.
    private const string CodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private readonly ConcurrentDictionary<string, Room> _rooms = new();

    public int Count => _rooms.Count;

    public Room Create()
    {
        while (true)
        {
            var code = string.Concat(Enumerable.Range(0, 4).Select(_ => CodeAlphabet[Random.Shared.Next(CodeAlphabet.Length)]));
            var room = new Room(code, Guid.NewGuid().ToString("N"), clock);
            if (_rooms.TryAdd(code, room)) return room;
        }
    }

    public Room Get(string code) =>
        TryGet(code) ?? throw new GameRuleException("No room with that code. Check the shared screen.");

    public Room? TryGet(string? code) =>
        _rooms.TryGetValue((code ?? "").Trim().ToUpperInvariant(), out var room) ? room : null;

    public void RemoveIdle(TimeSpan idleFor)
    {
        var now = clock.GetUtcNow();
        foreach (var room in _rooms.Values)
        {
            lock (room)
            {
                if (room.IsEmpty && now - room.LastActivity > idleFor) _rooms.TryRemove(room.Code, out _);
            }
        }
    }
}

public sealed class IdleRoomCleaner(RoomRegistry rooms) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        while (await timer.WaitForNextTickAsync(stoppingToken))
            rooms.RemoveIdle(TimeSpan.FromMinutes(15));
    }
}
