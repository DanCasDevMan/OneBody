using Microsoft.AspNetCore.SignalR;
using OneBody.Server.Game;

namespace OneBody.Server.Hubs;

public sealed record PlayerView(string Id, string Name, string Color, string[] Parts, int Team, bool Connected);

public sealed record RoomView(
    string Code, Phase Phase, int Round, int Teams, PlayerView[] Players,
    RunResult? LastResult, RunResult[] Bests, bool HostConnected);

public sealed record HostResult(string Code, string HostToken);

public sealed record JoinResult(string Code, string Token, string PlayerId);

/// <summary>
/// The shared screen calls the Host* methods; phones call Join/Input. Inputs go straight to the
/// host connection, which runs the physics, so they never wait on a room-wide broadcast.
/// </summary>
public sealed class GameHub(RoomRegistry rooms) : Hub
{
    private const string RoomKey = "room";
    private const string HostKey = "host";

    // ---- Host (the shared screen) ----

    public async Task<HostResult> HostCreate()
    {
        var room = rooms.Create();
        lock (room) room.HostConnectionId = Context.ConnectionId;
        await Bind(room, asHost: true);
        await Broadcast(room);
        return new HostResult(room.Code, room.HostToken);
    }

    public async Task HostRejoin(string code, string hostToken)
    {
        var room = rooms.Get(code);
        lock (room)
        {
            if (room.HostToken != hostToken) throw new GameRuleException("That room belongs to another screen.");
            room.HostConnectionId = Context.ConnectionId;
            room.Touch();
        }
        await Bind(room, asHost: true);
        await Broadcast(room);
    }

    public Task HostStart(int teams) => AsHost(room => room.Start(teams));

    public Task HostFinish(string level, double timeSeconds, int faceplants, bool grabbedFlag, int winner)
    {
        var name = (level ?? "").Trim();
        if (name.Length > 40) name = name[..40];
        var result = new RunResult(name, Math.Round(timeSeconds, 2), faceplants, grabbedFlag, Math.Clamp(winner, -1, 1));
        return AsHost(room => room.Finish(result));
    }

    public Task HostBackToLobby() => AsHost(room => room.BackToLobby());

    public Task HostKick(string playerId) => AsHost(room => room.Remove(playerId));

    /// <summary>A buzz on one phone: a foot landing, a hand grabbing, the creature falling over.</summary>
    public async Task HostHaptic(string playerId, string kind)
    {
        var room = CurrentRoom();
        if (room is null || !IsHost()) return;
        string? connection;
        lock (room) connection = room.Players.FirstOrDefault(p => p.Id == playerId)?.ConnectionId;
        if (connection is not null) await Clients.Client(connection).SendAsync("haptic", kind);
    }

    // ---- Phones ----

    public async Task<JoinResult> Join(string code, string name)
    {
        var room = rooms.Get(code);
        Player player;
        lock (room) player = room.Join(name, Context.ConnectionId);
        await Bind(room, asHost: false);
        await Broadcast(room);
        return new JoinResult(room.Code, player.Token, player.Id);
    }

    public async Task<JoinResult> Rejoin(string code, string token)
    {
        var room = rooms.Get(code);
        Player player;
        lock (room) player = room.Rejoin(token, Context.ConnectionId);
        await Bind(room, asHost: false);
        await Broadcast(room);
        return new JoinResult(room.Code, player.Token, player.Id);
    }

    public async Task Leave()
    {
        var room = CurrentRoom();
        if (room is null) return;
        lock (room)
        {
            var player = room.ByConnection(Context.ConnectionId);
            if (player is not null) room.Remove(player.Id);
        }
        await Groups.RemoveFromGroupAsync(Context.ConnectionId, room.Code);
        Context.Items.Remove(RoomKey);
        await Broadcast(room);
    }

    /// <summary>
    /// A pad on a phone moved. x and y are -1..1 (y up); grip is the GRAB button.
    /// Sent many times a second, so phones fire-and-forget it and it does no broadcast.
    /// </summary>
    public async Task Input(int slot, float x, float y, bool grip)
    {
        var room = CurrentRoom();
        if (room is null) return;
        string? host, part, playerId;
        lock (room)
        {
            var player = room.ByConnection(Context.ConnectionId);
            if (player is null) return;
            host = room.HostConnectionId;
            part = room.PartFor(player, slot);
            playerId = player.Id;
        }
        if (host is null || part is null) return;
        await Clients.Client(host).SendAsync("input", playerId, part, Math.Clamp(x, -1, 1), Math.Clamp(y, -1, 1), grip);
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        var room = CurrentRoom();
        if (room is not null)
        {
            lock (room)
            {
                if (room.HostConnectionId == Context.ConnectionId) room.HostConnectionId = null;
                var player = room.ByConnection(Context.ConnectionId);
                if (player is not null) player.ConnectionId = null;
                room.Touch();
            }
            await Broadcast(room);
        }
        await base.OnDisconnectedAsync(exception);
    }

    // ---- Helpers ----

    private async Task Bind(Room room, bool asHost)
    {
        Context.Items[RoomKey] = room.Code;
        Context.Items[HostKey] = asHost;
        await Groups.AddToGroupAsync(Context.ConnectionId, room.Code);
    }

    private Room? CurrentRoom() =>
        Context.Items.TryGetValue(RoomKey, out var code) ? rooms.TryGet(code as string) : null;

    private bool IsHost() => Context.Items.TryGetValue(HostKey, out var h) && h is true;

    private async Task AsHost(Action<Room> change)
    {
        var room = CurrentRoom();
        if (room is null || !IsHost()) throw new HubException("Only the shared screen can do that.");
        lock (room) change(room);
        await Broadcast(room);
    }

    private Task Broadcast(Room room)
    {
        RoomView view;
        lock (room)
        {
            view = new RoomView(
                room.Code, room.Phase, room.Round, room.Teams,
                room.Players.Select(p => new PlayerView(p.Id, p.Name, p.Color, p.Parts, p.Team, p.Connected)).ToArray(),
                room.LastResult, room.Bests.ToArray(), room.HostConnectionId is not null);
        }
        return Clients.Group(room.Code).SendAsync("state", view);
    }
}

/// <summary>Turns rule errors from <see cref="Room"/> into messages the client can show.</summary>
public sealed class RuleErrorFilter : IHubFilter
{
    public async ValueTask<object?> InvokeMethodAsync(
        HubInvocationContext context, Func<HubInvocationContext, ValueTask<object?>> next)
    {
        try { return await next(context); }
        catch (GameRuleException e) { throw new HubException(e.Message); }
    }
}
