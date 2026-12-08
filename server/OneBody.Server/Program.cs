using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.SignalR;
using OneBody.Server.Game;
using OneBody.Server.Hubs;

var builder = WebApplication.CreateBuilder(args);

builder.Services
    .AddSignalR(o => o.AddFilter<RuleErrorFilter>())
    .AddJsonProtocol(o => o.PayloadSerializerOptions.Converters.Add(
        new JsonStringEnumConverter(JsonNamingPolicy.CamelCase)));

builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<RoomRegistry>();
builder.Services.AddHostedService<IdleRoomCleaner>();

var app = builder.Build();

// In production the Angular build is copied into wwwroot, so one process serves both.
app.UseDefaultFiles();
app.UseStaticFiles();

app.MapHub<GameHub>("/hubs/game");
app.MapGet("/api/health", (RoomRegistry rooms) => Results.Ok(new { status = "ok", rooms = rooms.Count }));

// When the shared screen is opened on localhost, phones can't use that address. This lists the
// machine's LAN addresses so the join QR code can point at one of them instead.
app.MapGet("/api/lan", () => Results.Ok(NetworkInterface.GetAllNetworkInterfaces()
    .Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback)
    .SelectMany(n => n.GetIPProperties().UnicastAddresses)
    .Where(a => a.Address.AddressFamily == AddressFamily.InterNetwork && !a.Address.ToString().StartsWith("169.254."))
    .Select(a => a.Address.ToString())
    .Distinct()));

app.MapFallbackToFile("index.html");

app.Run();
