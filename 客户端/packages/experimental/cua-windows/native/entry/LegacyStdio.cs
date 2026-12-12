// Private adapter for the current PID/window/index CUA protocol; no public modern API is exposed.
using System.Diagnostics;
using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using DeepSeek.Cua.Protocol;

namespace DeepSeek.Cua.Windows;

internal static class LegacyStdio
{
    internal static async Task Run(JsonElement limits)
    {
        int Positive(string key)
        {
            if (!limits.GetProperty(key).TryGetInt32(out var value) || value <= 0)
                throw new NativeFailure("INVALID_CONFIG", key + " must be positive");
            return value;
        }
        var interval = limits.GetProperty("textEventIntervalMs").GetDouble();
        if (!double.IsFinite(interval) || interval < 0 || interval > 1000)
            throw new NativeFailure("INVALID_CONFIG", "Invalid text event interval");
        var config = new NativeConfig(Positive("maxRequestBytes"), Positive("maxResponseBytes"), Positive("axTimeoutMs"),
            interval, Positive("screenshotTimeoutMs"), Positive("timeoutMs"),
            Positive("graceMs"), Positive("pollIntervalMs"), Positive("timeoutMs"), 1, 1);
        await using var mta = new MtaDispatcher();
        await using var sta = new StaDispatcher();
        await using var executor = new DesktopExecutor(mta, sta);
        var adapter = new LegacyObjects(executor, mta, sta, config);
        using var input = Console.OpenStandardInput();
        using var output = Console.OpenStandardOutput();
        using var writer = new SemaphoreSlim(1);
        var reader = new FrameReader(input);
        CancellationTokenSource? cancellation = null;
        Task? active = null;
        string? activeId = null;
        async Task Write(object frame)
        {
            var bytes = JsonSerializer.SerializeToUtf8Bytes(frame, WireJson.Options);
            if (bytes.Length + 1 > config.MaxResponseBytes)
                bytes = JsonSerializer.SerializeToUtf8Bytes(new { id = activeId, error = new { code = "NATIVE_RESPONSE_LIMIT", message = "Response exceeds the configured byte limit" } }, WireJson.Options);
            await writer.WaitAsync();
            try { await output.WriteAsync(bytes, 0, bytes.Length); await output.WriteAsync(new byte[] { 10 }, 0, 1); await output.FlushAsync(); }
            finally { writer.Release(); }
        }
        try
        {
            string? line;
            while ((line = await reader.ReadAsync(config.MaxRequestBytes, CancellationToken.None)) is not null)
            {
                var frame = WireJson.Parse(line);
                if (frame.TryGetProperty("type", out var type))
                {
                    if (type.GetString() != "cancel" || !frame.TryGetProperty("id", out var id))
                        throw new NativeFailure("INVALID_REQUEST", "Unknown control frame");
                    if (id.GetString() == activeId) cancellation?.Cancel();
                    continue;
                }
                var parsed = NativeRequest.ParseLegacy(frame);
                var requestId = parsed.Id;
                if (active is { IsCompleted: false })
                {
                    await Write(new { id = requestId, error = new { code = "NATIVE_BUSY", message = "Await the previous operation; no input was repeated" } });
                    continue;
                }
                if (active is not null) await active;
                cancellation?.Dispose();
                cancellation = new CancellationTokenSource(config.TimeoutMs);
                activeId = requestId;
                var token = cancellation.Token;
                active = Task.Run(async () =>
                {
                    object response;
                    try { response = new { id = requestId, result = await adapter.Execute(frame, token) }; }
                    catch (OperationCanceledException) { response = new { id = requestId, error = new { code = "NATIVE_CANCELLED", message = "Operation cancelled; partial input may have taken effect. Observe before further input." } }; }
                    catch (NativeFailure error) { response = new { id = requestId, error = new { code = error.Code, message = error.Message } }; }
                    catch (UnauthorizedAccessException) { response = new { id = requestId, error = new { code = "PERMISSION_DENIED", message = "Windows refused access; do not use another route to bypass this refusal" } }; }
                    catch (Exception error) { response = new { id = requestId, error = new { code = "OUTCOME_UNKNOWN", message = $"Windows operation failed (0x{error.HResult:X8}); effects may be partial. Read fresh state before further input." } }; }
                    await Write(response);
                });
            }
        }
        finally
        {
            cancellation?.Cancel();
            if (active is not null) await active;
            cancellation?.Dispose();
            await adapter.Dispose();
        }
    }
}

internal sealed class LegacyObjects(DesktopExecutor executor, MtaDispatcher mta, StaDispatcher sta, NativeConfig config)
{
    private sealed record Selection(AppState App, string Path, string Digest)
    {
        internal int? Pid;
        internal long Started;
        internal Dictionary<string, (nint Window, string[] Elements)> Snapshots = new(StringComparer.Ordinal);
    }
    private readonly ClientState state = new();
    private readonly HeldInputs held = new(input => Input.Send(input));
    private readonly Dictionary<string, Selection> selected = new(StringComparer.Ordinal);
    private readonly Dictionary<int, nint> windows = [];
    private readonly Dictionary<nint, int> windowIds = [];
    private int nextWindow;
    private NativeFailure? operationFailure;
    private void ReportFailure(NativeFailure error) => Interlocked.CompareExchange(ref operationFailure, error, null);
    private RequestContext Context(CancellationToken token) => new(config, token, mta, sta, ReportFailure, held);
    private static JsonElement Json(object value) => WireJson.Parse(JsonSerializer.Serialize(value, WireJson.Options));
    private static Dictionary<string, object?> Fields(JsonElement value) => value.EnumerateObject().ToDictionary(item => item.Name, item => (object?)item.Value.Clone());
    private static string Text(JsonElement value, string key) => value.GetProperty(key).GetString()!;
    private static object Action() => new { dispatched = true, verified = false };
    private int WindowId(nint hwnd)
    {
        if (windowIds.TryGetValue(hwnd, out var id)) return id;
        id = checked(++nextWindow); windowIds.Add(hwnd, id); windows.Add(id, hwnd); return id;
    }
    private static int Pid(nint hwnd) { Win32.GetWindowThreadProcessId(hwnd, out var pid); return checked((int)pid); }
    private static void Bind(Selection item, int pid)
    {
        using var process = Process.GetProcessById(pid);
        item.Pid = pid; item.Started = process.StartTime.ToUniversalTime().Ticks;
    }
    private static void Current(Selection item)
    {
        if (item.Pid is not { } pid) throw new NativeFailure("APP_ACCESS_REQUIRED", "Launch the approved application before observing it");
        try
        {
            using var process = Process.GetProcessById(pid);
            if (process.StartTime.ToUniversalTime().Ticks != item.Started
                || !string.Equals(Applications.RunningExecutable(pid), item.Path, StringComparison.OrdinalIgnoreCase))
                throw new NativeFailure("STALE_APP", "The selected process identity changed; select the application again");
        }
        catch (ArgumentException) { throw new NativeFailure("STALE_APP", "The selected process exited; select the application again"); }
    }
    private nint Target(Selection item, JsonElement parameters, RequestContext context)
    {
        Current(item);
        if (parameters.TryGetProperty("windowId", out var requested))
        {
            if (!windows.TryGetValue(requested.GetInt32(), out var known) || Pid(known) != item.Pid)
                throw new NativeFailure("WINDOW_CHANGED", "Select a current window of the authorized process");
            return Windows.Resolve(item.App, known, context).Handle;
        }
        var owned = Windows.Refresh(item.App, context).Where(window => window.ProcessId == item.Pid).ToArray();
        return Windows.Default(item.App, owned)?.Handle
            ?? throw new NativeFailure("WINDOW_NOT_FOUND", "The selected application has no window");
    }
    private object Window(Selection item, WindowState window, RequestContext context)
    {
        var value = Fields(Json(window.Describe(item.App, context)));
        value["windowId"] = WindowId(window.Handle); value["pid"] = item.Pid;
        return value;
    }
    private async Task<JsonElement> Native(string id, string method, Dictionary<string, object?> parameters, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        var result = await executor.Execute(new NativeRequest(id, method, Json(parameters)), state, config, token, ReportFailure);
        token.ThrowIfCancellationRequested();
        if (operationFailure is { } failure) throw failure;
        return Json(result);
    }
    internal async Task<object> Execute(JsonElement frame, CancellationToken token)
    {
        operationFailure = null;
        var id = Text(frame, "id"); var method = Text(frame, "method"); var parameters = frame.GetProperty("params");
        var context = Context(token); token.ThrowIfCancellationRequested();
        if (method == "getCapabilities")
        {
            var locked = DesktopSession.Locked();
            return new { platform = "windows", permissions = new { accessibility = locked == false, screenRecording = locked == false && WindowCapture.IsSupported },
                sessionLocked = locked, coordinateSpace = "screenshot-pixels", browser = false,
                methods = new[] { "getCapabilities", "listApps", "findApps", "getApp", "activate", "show", "listWindows", "getState", "hover", "click", "setValue", "selectText", "performSecondaryAction", "typeText", "paste", "pressKey", "scroll", "drag", "screenshot" } };
        }
        DesktopSession.RequireInteractive();
        if (method == "listApps")
            return DesktopWindows.Observe(context).Windows.GroupBy(window => window.ProcessId).Select(group =>
                new { pid = (int)group.Key, name = group.First().ProcessName }).ToArray();
        if (method == "findApps")
        {
            var matches = Json(await DesktopWindows.FindApps(Text(parameters, "query"), parameters.GetProperty("maxAppMatches").GetInt32(), context));
            var observed = DesktopWindows.Observe(context).Windows;
            return matches.EnumerateArray().Select(match =>
            {
                var appId = Text(match, "id"); var running = observed.FirstOrDefault(window => window.AppId == appId);
                var value = new Dictionary<string, object?> { ["id"] = appId, ["displayName"] = Text(match, "displayName"),
                    ["path"] = running?.ExecutablePath ?? appId, ["isRunning"] = running is not null };
                if (running is not null) value["pid"] = (int)running.ProcessId;
                return value;
            }).ToArray();
        }
        if (method == "getApp")
        {
            var selector = Text(parameters, "selector");
            var observed = DesktopWindows.Observe(context).Windows;
            var pid = int.TryParse(selector, NumberStyles.None, CultureInfo.InvariantCulture, out var number) ? number : (int?)null;
            bool Matches(ResolvedWindow window) => window.AppId == selector
                || window.ProcessName.Equals(selector, StringComparison.OrdinalIgnoreCase)
                || window.ExecutablePath?.Equals(selector, StringComparison.OrdinalIgnoreCase) == true;
            var candidate = pid is { } processId ? observed.FirstOrDefault(window => window.ProcessId == processId)
                : observed.FirstOrDefault(Matches);
            if (pid is null && observed.Where(Matches)
                .Select(window => window.ProcessId).Distinct().Skip(1).Any())
                throw new NativeFailure("AMBIGUOUS_APP", "Several processes match; select an exact process id");
            if (pid is not null && candidate is null) throw new NativeFailure("APP_NOT_FOUND", "The process has no accessible application window");
            var app = await DesktopWindows.Select(candidate?.AppId ?? selector, context);
            var path = candidate is null ? Applications.ResolveExecutable(selector) : Applications.RunningExecutable((int)candidate.ProcessId);
            var identity = Applications.Digest(path);
            var item = new Selection(app, path, identity);
            if (candidate is not null) Bind(item, (int)candidate.ProcessId);
            selected.Add(app.Handle, item); state.Apps.Add(app.Handle, app);
            return new { appHandle = app.Handle, pid = item.Pid, name = app.Name, authorization = new { id = identity, name = app.Name, executablePath = path, persistable = false } };
        }
        if (!selected.TryGetValue(Text(parameters, "appHandle"), out var selection))
            throw new NativeFailure("STALE_APP", "Select this application on the current helper connection");
        var args = Fields(parameters);
        if (method == "launchApp")
        {
            if (Applications.Digest(selection.Path) != selection.Digest) throw new NativeFailure("APP_IDENTITY_UNAVAILABLE", "The executable cannot be verified");
            await Native(id, method, args, token);
            var launched = Windows.Refresh(selection.App, context);
            if (launched.Select(window => window.ProcessId).Distinct().Skip(1).Any())
                throw new NativeFailure("AMBIGUOUS_APP", "Launch was dispatched and several processes appeared; select a process id without repeating the launch");
            var match = launched.FirstOrDefault()
                ?? throw new NativeFailure("APP_NOT_FOUND", "Launch was dispatched but no application window appeared; observe before repeating");
            Bind(selection, (int)match.ProcessId);
            return new { appHandle = selection.App.Handle, pid = selection.Pid, name = selection.App.Name };
        }
        Current(selection);
        if (method == "listWindows") return Windows.Refresh(selection.App, context).Where(window => window.ProcessId == selection.Pid)
            .Select(window => Window(selection, window, context)).ToArray();
        if (method == "activate")
        {
            Windows.Activate(selection.App, Windows.Resolve(selection.App, Target(selection, parameters, context), context), context);
            return Action();
        }
        nint target;
        if (parameters.TryGetProperty("snapshotId", out var snapshotValue) && parameters.TryGetProperty("elementIndex", out var index))
        {
            if (!selection.Snapshots.TryGetValue(snapshotValue.GetString()!, out var snapshot) || index.GetInt32() < 0 || index.GetInt32() >= snapshot.Elements.Length)
                throw new NativeFailure("STALE_SNAPSHOT", "Read fresh state and use an index from it");
            target = snapshot.Window;
            args.Remove("elementIndex"); args["elementId"] = snapshot.Elements[index.GetInt32()];
        }
        else target = Target(selection, parameters, context);
        if (Pid(target) != selection.Pid) throw new NativeFailure("WINDOW_CHANGED", "The window owner changed");
        args["windowId"] = target.ToString(CultureInfo.InvariantCulture);
        if (parameters.TryGetProperty("modifiers", out var modifiers)) args["modifiers"] = modifiers.EnumerateArray().Select(value => value.GetString() switch
        {
            "control" => "ctrl", "option" => "alt", "command" => "win",
            "shift" => "shift", "fn" => throw new NativeFailure("UNSUPPORTED", "Windows has no application-directed Fn key"),
            _ => throw new NativeFailure("INVALID_ARGUMENT", "Unknown modifier"),
        }).ToArray();
        if (method == "getState")
        {
            foreach (var old in selection.Snapshots.Where(pair => pair.Value.Window == target).Select(pair => pair.Key).ToArray()) selection.Snapshots.Remove(old);
            var native = await Native(id, method, args, token);
            var snapshot = selection.App.Snapshots[target];
            var elements = snapshot.Elements.Keys.ToArray();
            var tree = native.GetProperty("tree").GetString()!;
            var indices = elements.Select((element, index) => (element, index)).ToDictionary(pair => pair.element, pair => pair.index, StringComparer.Ordinal);
            tree = Regex.Replace(tree, @"(?m)^(\s*-\s*)\[([^\]\r\n]+)\]", match => indices.TryGetValue(match.Groups[2].Value, out var index)
                ? match.Groups[1].Value + "[" + index.ToString(CultureInfo.InvariantCulture) + "]" : match.Value);
            selection.Snapshots.Add(snapshot.Id, (target, elements));
            var result = Fields(native); result["tree"] = tree; result["pid"] = selection.Pid;
            result["windowId"] = parameters.TryGetProperty("windowId", out var requested) ? requested.GetInt32() : null;
            result["focusedWindowId"] = WindowId(target);
            result["windows"] = selection.App.Windows.Values.Where(window => window.ProcessId == selection.Pid && window.IsCurrent).Select(window => Window(selection, window, context)).ToArray();
            return result;
        }
        if (method == "performSecondaryAction")
        {
            args["action"] = Text(parameters, "action"); method = "performAction";
        }
        if (method == "hover")
        {
            var window = Windows.Resolve(selection.App, target, context); window.RequireControl();
            double x, y;
            if (args.TryGetValue("elementId", out var elementId))
            {
                var point = await mta.Invoke(() =>
                {
                    var reference = Accessibility.Element(selection.App, window, Text(parameters, "snapshotId"), (string)elementId!, context);
                    var bounds = context.Ax(() => reference.Element.Current.BoundingRectangle); var geometry = window.Geometry(selection.App, context);
                    window.Observe(geometry);
                    return (X: bounds.X + bounds.Width / 2 - geometry.Pixels.Left, Y: bounds.Y + bounds.Height / 2 - geometry.Pixels.Top);
                }, token);
                x = point.X; y = point.Y;
            }
            else { x = parameters.GetProperty("x").GetDouble(); y = parameters.GetProperty("y").GetDouble(); }
            var moved = Fields(Json(Input.MouseMove(selection.App, window, x, y, context))); moved["verified"] = false; return moved;
        }
        if (method == "click" && args.TryGetValue("elementId", out var clicked)
            && !parameters.TryGetProperty("mouseButton", out _) && !parameters.TryGetProperty("modifiers", out _)
            && (!parameters.TryGetProperty("clickCount", out var count) || count.GetInt32() == 1))
        {
            var window = Windows.Resolve(selection.App, target, context); window.RequireControl();
            var invoked = await mta.Invoke(() => AccessibilityActions.Invoke(
                Accessibility.Element(selection.App, window, Text(parameters, "snapshotId"), (string)clicked!, context), context), token);
            if (operationFailure is { } failure) throw failure;
            if (invoked) return Action();
        }
        var response = await Native(id, method, args, token);
        if (method == "screenshot")
        {
            var result = Fields(response); result["windowId"] = WindowId(target); result["coordinateSpace"] = "window-points"; return result;
        }
        if (method == "show")
        {
            var result = Fields(response); result["windowId"] = WindowId(target); result["verified"] = false; return result;
        }
        return Action();
    }
    internal async Task Dispose() { await executor.ReleaseConnection(state, config.GraceMs); state.Clear(); }
}
