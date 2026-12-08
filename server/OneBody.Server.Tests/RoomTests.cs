using OneBody.Server.Game;

namespace OneBody.Server.Tests;

public class RoomTests
{
    private static Room NewRoom() => new("ABCD", "host-token", TimeProvider.System);

    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    [InlineData(3)]
    [InlineData(4)]
    [InlineData(5)]
    public void Split_gives_every_leg_to_someone_and_no_part_twice(int controllers)
    {
        var split = Parts.Split(controllers);
        var all = split.SelectMany(p => p).ToList();

        Assert.Equal(controllers, split.Count);
        Assert.Equal(all.Count, all.Distinct().Count());
        Assert.Contains(Parts.LeftLeg, all);
        Assert.Contains(Parts.RightLeg, all);
    }

    [Fact]
    public void Start_hands_out_parts_to_at_most_five_and_benches_the_rest()
    {
        var room = NewRoom();
        for (var i = 0; i < 7; i++) room.Join($"P{i}", $"c{i}");

        room.Start();

        Assert.Equal(Phase.Playing, room.Phase);
        Assert.Equal(5, room.Players.Count(p => p.Parts.Length > 0));
        Assert.Equal(2, room.Players.Count(p => p.Parts.Length == 0));
        Assert.Equal(5, room.Players.SelectMany(p => p.Parts).Distinct().Count());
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
        Assert.Equal([Parts.LeftLeg, Parts.RightLeg], room.Players[0].Parts);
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
        Assert.Equal(Parts.RightLeg, room.PartFor(ann, 1));
        Assert.Null(room.PartFor(ann, 2));

        room.Finish(new RunResult(42, 1, false));
        Assert.Null(room.PartFor(ann, 0));
    }

    [Fact]
    public void Best_result_keeps_the_fastest_run()
    {
        var room = NewRoom();
        room.Join("Ann", "c1");

        room.Start();
        room.Finish(new RunResult(60, 3, false));
        room.Start();
        room.Finish(new RunResult(45, 0, true));
        room.Start();
        room.Finish(new RunResult(80, 9, false));

        Assert.Equal(45, room.BestResult!.TimeSeconds);
        Assert.Equal(80, room.LastResult!.TimeSeconds);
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
