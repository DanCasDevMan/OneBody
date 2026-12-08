namespace OneBody.Server.Game;

public enum Phase { Lobby, Playing, Finished }

public sealed class Player
{
    public required string Id { get; init; }
    public required string Name { get; set; }
    public required string Token { get; init; }
    public required string Color { get; init; }
    public string? ConnectionId { get; set; }
    public string[] Parts { get; set; } = [];
    public bool Connected => ConnectionId is not null;
}

public sealed record RunResult(double TimeSeconds, int Faceplants, bool GrabbedFlag);

/// <summary>
/// One shared screen (the host) and the phones that control the creature on it.
/// The host runs the physics; the server only keeps the room and relays inputs.
/// Not thread-safe on its own: callers lock the room around every change.
/// </summary>
public sealed class Room(string code, string hostToken, TimeProvider clock)
{
    public const int MaxPlayers = 12;
    public const int MaxNameLength = 16;

    private static readonly string[] Palette =
        ["#ff6b6b", "#4dabf7", "#ffd43b", "#51cf66", "#cc5de8", "#ff922b", "#22b8cf", "#f06595", "#94d82d", "#845ef7", "#fab005", "#20c997"];

    private readonly List<Player> _players = [];
    private readonly Random _random = new();

    public string Code { get; } = code;
    public string HostToken { get; } = hostToken;
    public string? HostConnectionId { get; set; }
    public Phase Phase { get; private set; } = Phase.Lobby;
    public int Round { get; private set; }
    public RunResult? LastResult { get; private set; }
    public RunResult? BestResult { get; private set; }
    public DateTimeOffset LastActivity { get; private set; } = clock.GetUtcNow();
    public IReadOnlyList<Player> Players => _players;

    public bool IsEmpty => HostConnectionId is null && _players.All(p => !p.Connected);

    public void Touch() => LastActivity = clock.GetUtcNow();

    /// <summary>Someone joining mid-run sits on the bench until the next start.</summary>
    public Player Join(string rawName, string connectionId)
    {
        var name = CleanName(rawName);
        if (_players.Any(p => p.Name.Equals(name, StringComparison.OrdinalIgnoreCase)))
            throw new GameRuleException("Someone already has that name.");
        if (_players.Count >= MaxPlayers)
            throw new GameRuleException("This room is full.");

        var player = new Player
        {
            Id = Guid.NewGuid().ToString("N")[..8],
            Name = name,
            Token = Guid.NewGuid().ToString("N"),
            Color = Palette.First(c => _players.All(p => p.Color != c)),
            ConnectionId = connectionId,
        };
        _players.Add(player);
        Touch();
        return player;
    }

    public Player Rejoin(string token, string connectionId)
    {
        var player = _players.FirstOrDefault(p => p.Token == token)
            ?? throw new GameRuleException("That spot in the room is gone. Join again.");
        player.ConnectionId = connectionId;
        Touch();
        return player;
    }

    public void Remove(string playerId)
    {
        _players.RemoveAll(p => p.Id == playerId);
        Touch();
    }

    public Player? ByConnection(string connectionId) =>
        _players.FirstOrDefault(p => p.ConnectionId == connectionId);

    /// <summary>Hands out body parts and starts a run. Each start reshuffles who controls what.</summary>
    public void Start()
    {
        var active = _players.Where(p => p.Connected).ToList();
        if (active.Count == 0) throw new GameRuleException("Someone needs to join on their phone first.");

        foreach (var p in _players) p.Parts = [];
        var chosen = active.OrderBy(_ => _random.Next()).Take(Parts.MaxControllers).ToList();
        var split = Parts.Split(chosen.Count);
        for (var i = 0; i < chosen.Count; i++) chosen[i].Parts = split[i];

        Phase = Phase.Playing;
        Round++;
        LastResult = null;
        Touch();
    }

    public void Finish(RunResult result)
    {
        if (Phase != Phase.Playing) return;
        LastResult = result;
        if (BestResult is null || result.TimeSeconds < BestResult.TimeSeconds) BestResult = result;
        Phase = Phase.Finished;
        Touch();
    }

    public void BackToLobby()
    {
        Phase = Phase.Lobby;
        foreach (var p in _players) p.Parts = [];
        Touch();
    }

    /// <summary>The part a player's phone means by its n-th pad, or null if that pad isn't theirs.</summary>
    public string? PartFor(Player player, int slot) =>
        Phase == Phase.Playing && slot >= 0 && slot < player.Parts.Length ? player.Parts[slot] : null;

    public static string CleanName(string? raw)
    {
        var name = string.Join(' ', (raw ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        if (name.Length == 0) throw new GameRuleException("Pick a name first.");
        return name.Length > MaxNameLength ? name[..MaxNameLength] : name;
    }
}

public sealed class GameRuleException(string message) : Exception(message);
