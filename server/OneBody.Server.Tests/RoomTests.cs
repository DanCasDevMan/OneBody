using OneBody.Server.Game;

namespace OneBody.Server.Tests;

public class RoomTests
{
    private static Room NewRoom() => new("ABCD", "host-token", TimeProvider.System);

    private static RunResult Coop(string level, double time) => new(level, time, 0, false, -1);

    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    [InlineData(3)]
    [InlineData(4)]
    [InlineData(5)]
    public void Split_gives_every_limb_to_someone_and_no_part_twice(int controllers)
    {
        var split = Parts.Split(controllers);
        var all = split.SelectMany(p => p).ToList();

        Assert.Equal(controllers, split.Count);
        Assert.Equal(all.Count, all.Distinct().Count());
        Assert.Contains(Parts.LeftLeg, all);
        Assert.Contains(Parts.RightLeg, all);
        Assert.Contains(Parts.LeftArm, all);
        Assert.Contains(Parts.RightArm, all);
    }

    [Fact]
    public void Start_hands_out_parts_to_at_most_five_and_benches_the_rest()
    {
        var room = NewRoom();
        for (var i = 0; i < 7; i++) room.Join($"P{i}", $"c{i}");

        room.Start();

        Assert.Equal(Phase.Playing, room.Phase);
        Assert.Equal(1, room.Teams);
        Assert.Equal(5, room.Players.Count(p => p.Parts.Length > 0));
        Assert.Equal(2, room.Players.Count(p => p.Parts.Length == 0));
        Assert.Equal(5, room.Players.SelectMany(p => p.Parts).Distinct().Count());
        Assert.All(room.Players, p => Assert.Equal(0, p.Team));
    }

    [Fact]
    public void Versus_splits_players_into_two_full_creatures()
    {
        var room = NewRoom();
        for (var i = 0; i < 5; i++) room.Join($"P{i}", $"c{i}");

        room.Start(teams: 2);

        Assert.Equal(2, room.Teams);
        var red = room.Players.Where(p => p.Team == 0).ToList();
        var blue = room.Players.Where(p => p.Team == 1).ToList();
        Assert.Equal(3, red.Count);
        Assert.Equal(2, blue.Count);
        foreach (var team in new[] { red, blue })
        {
            var parts = team.SelectMany(p => p.Parts).ToList();
            Assert.Equal(parts.Count, parts.Distinct().Count());
            Assert.Contains(Parts.LeftArm, parts);
            Assert.Contains(Parts.RightLeg, parts);
        }
    }

    [Fact]
    public void Versus_benches_players_beyond_five_per_team()
    {
        var room = NewRoom();
        for (var i = 0; i < 12; i++) room.Join($"P{i}", $"c{i}");

        room.Start(teams: 2);

        Assert.Equal(10, room.Players.Count(p => p.Parts.Length > 0));
        Assert.Equal(5, room.Players.Count(p => p.Team == 0 && p.Parts.Length > 0));
        Assert.Equal(5, room.Players.Count(p => p.Team == 1 && p.Parts.Length > 0));
    }

    [Fact]
    public void Versus_needs_two_phones()
    {
        var room = NewRoom();
        room.Join("Ann", "c1");
        Assert.Throws<GameRuleException>(() => room.Start(teams: 2));
        Assert.Throws<GameRuleException>(() => room.Start(teams: 3));
    }

    [Fact]
    public void Disconnected_players_get_no_parts()
    {
        var room = NewRoom();
        room.Join("Ann", "c1");
        var bob = room.Join("Bob", "c2");
        bob.ConnectionId = null;

        room.Start();

        Assert.Empty(bob.Parts);
        Assert.Equal([Parts.LeftLeg, Parts.RightLeg, Parts.LeftArm, Parts.RightArm], room.Players[0].Parts);
    }

    [Fact]
    public void Start_needs_someone_on_a_phone()
    {
        Assert.Throws<GameRuleException>(() => NewRoom().Start());
    }

    [Fact]
    public void Names_are_trimmed_capped_and_unique()
    {
        var room = NewRoom();
        var p = room.Join("   Very   long name that keeps going  ", "c1");

        Assert.Equal("Very long name t", p.Name);
        Assert.Throws<GameRuleException>(() => room.Join("very LONG name t", "c2"));
        Assert.Throws<GameRuleException>(() => room.Join("   ", "c3"));
    }

    [Fact]
    public void Inputs_only_map_to_parts_while_playing()
    {
        var room = NewRoom();
        var ann = room.Join("Ann", "c1");
        Assert.Null(room.PartFor(ann, 0));

        room.Start();
        Assert.Equal(Parts.LeftLeg, room.PartFor(ann, 0));
        Assert.Equal(Parts.RightArm, room.PartFor(ann, 3));
        Assert.Null(room.PartFor(ann, 4));

        room.Finish(Coop("First Steps", 42));
        Assert.Null(room.PartFor(ann, 0));
    }

    [Fact]
    public void Bests_keep_the_fastest_coop_run_per_level()
    {
        var room = NewRoom();
        room.Join("Ann", "c1");
        room.Join("Bob", "c2");

        void Run(RunResult r, int teams = 1)
        {
            room.Start(teams);
            room.Finish(r);
        }

        Run(Coop("First Steps", 60));
        Run(Coop("First Steps", 45));
        Run(Coop("Monkey Bars", 80));
        Run(Coop("First Steps", 70));
        Run(new RunResult("First Steps", 10, 0, false, Winner: 1), teams: 2);

        Assert.Equal(2, room.Bests.Count);
        Assert.Equal(45, room.Bests.Single(b => b.Level == "First Steps").TimeSeconds);
        Assert.Equal(80, room.Bests.Single(b => b.Level == "Monkey Bars").TimeSeconds);
        Assert.Equal(1, room.LastResult!.Winner);
    }

    [Fact]
    public void Rejoin_with_token_restores_the_same_player()
    {
        var room = NewRoom();
        var ann = room.Join("Ann", "c1");
        ann.ConnectionId = null;

        var back = room.Rejoin(ann.Token, "c9");

        Assert.Same(ann, back);
        Assert.Equal("c9", ann.ConnectionId);
        Assert.Throws<GameRuleException>(() => room.Rejoin("nope", "c10"));
    }
}
