namespace OneBody.Server.Game;

/// <summary>The body parts of the creature, in the order they are handed out.</summary>
public static class Parts
{
    public const string LeftLeg = "leftLeg";
    public const string RightLeg = "rightLeg";
    public const string LeftArm = "leftArm";
    public const string RightArm = "rightArm";
    public const string Core = "core";

    public const int MaxControllers = 5;

    /// <summary>
    /// Which parts each controlling player gets, for a given number of controlling players.
    /// Fewer players means each one runs more of the body.
    /// </summary>
    public static IReadOnlyList<string[]> Split(int controllers) => controllers switch
    {
        <= 0 => [],
        1 => [[LeftLeg, RightLeg]],
        2 => [[LeftLeg, LeftArm], [RightLeg, RightArm]],
        3 => [[LeftLeg], [RightLeg], [LeftArm, RightArm]],
        4 => [[LeftLeg], [RightLeg], [LeftArm], [RightArm]],
        _ => [[LeftLeg], [RightLeg], [LeftArm], [RightArm], [Core]],
    };
}
