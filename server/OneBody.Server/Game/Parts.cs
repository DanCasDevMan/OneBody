namespace OneBody.Server.Game;

/// <summary>The body parts of a creature, in the order they are handed out.</summary>
public static class Parts
{
    public const string LeftLeg = "leftLeg";
    public const string RightLeg = "rightLeg";
    public const string LeftArm = "leftArm";
    public const string RightArm = "rightArm";
    public const string Core = "core";

    /// <summary>Most players one creature can take. Anyone beyond this sits on the bench.</summary>
    public const int MaxControllers = 5;

    /// <summary>
    /// Which parts each controlling player of one creature gets.
    /// Fewer players means each one runs more of the body; a solo player runs all four limbs.
    /// </summary>
    public static IReadOnlyList<string[]> Split(int controllers) => controllers switch
    {
        <= 0 => [],
        1 => [[LeftLeg, RightLeg, LeftArm, RightArm]],
        2 => [[LeftLeg, LeftArm], [RightLeg, RightArm]],
        3 => [[LeftLeg], [RightLeg], [LeftArm, RightArm]],
        4 => [[LeftLeg], [RightLeg], [LeftArm], [RightArm]],
        _ => [[LeftLeg], [RightLeg], [LeftArm], [RightArm], [Core]],
    };
}
