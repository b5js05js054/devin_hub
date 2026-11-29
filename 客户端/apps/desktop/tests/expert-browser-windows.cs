// Report visible top-level windows for Chromium processes using this test's temporary profiles.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Management;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

internal static class ExpertBrowserWindows {
    private const string Query = "SELECT Name, ProcessId, CommandLine FROM Win32_Process WHERE " +
        "Name='chrome.exe' OR Name='msedge.exe' OR Name='chrome-headless-shell.exe' OR Name='headless_shell.exe'";
    private static readonly Regex UserDirectory = new Regex(
        @"(?:^|\s)(?:""--user-data-dir=([^""]+)""|--user-data-dir=""([^""]+)""|--user-data-dir=([^\s""]+))(?=\s|$)");
    private static readonly Regex Subprocess = new Regex(@"(?:^|\s)""?--type=");
    private static readonly Regex Headless = new Regex(@"(?:^|\s)""?--headless(?:=[^\s""]+)?""?(?:\s|$)");

    private class Window { public int pid, left, top, right, bottom; public long hwnd; public string title; }
    private class Snapshot {
        public List<int> owners = new List<int>();
        public List<int> headless = new List<int>();
        public List<Window> windows = new List<Window>();
    }
    [StructLayout(LayoutKind.Sequential)] private struct Rect { public int left, top, right, bottom; }
    private delegate bool Visitor(IntPtr window, IntPtr unused);
    [DllImport("user32")] private static extern bool EnumWindows(Visitor visitor, IntPtr data);
    [DllImport("user32")] private static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
    [DllImport("user32")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32")] private static extern bool IsIconic(IntPtr window);
    [DllImport("user32")] private static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32")] private static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);
    [DllImport("dwmapi")] private static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);
    [DllImport("user32", CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr window, StringBuilder title, int size);
    [DllImport("user32", CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr window, StringBuilder name, int size);

    private static Snapshot Read(string root) {
        var result = new Snapshot();
        using (var search = new ManagementObjectSearcher(Query))
        using (var processes = search.Get()) {
            foreach (ManagementObject process in processes) using (process) {
                var args = process["CommandLine"] as string;
                if (args == null || Subprocess.IsMatch(args)) continue;
                var match = UserDirectory.Match(args);
                if (!match.Success) continue;
                var profile = match.Groups[1].Value + match.Groups[2].Value + match.Groups[3].Value;
                if (!Path.GetFullPath(profile).StartsWith(root, StringComparison.OrdinalIgnoreCase)) continue;
                int pid = Convert.ToInt32(process["ProcessId"]);
                result.owners.Add(pid);
                if (Headless.IsMatch(args) || ((string)process["Name"]).Contains("headless")) result.headless.Add(pid);
            }
        }
        EnumWindows(delegate(IntPtr window, IntPtr unused) {
            int pid, cloaked; Rect rect;
            GetWindowThreadProcessId(window, out pid);
            if (!result.owners.Contains(pid) || !IsWindowVisible(window) || IsIconic(window)) return true;
            if (DwmGetWindowAttribute(window, 14, out cloaked, 4) != 0 || cloaked != 0) return true;
            if (MonitorFromWindow(window, 0) == IntPtr.Zero || !GetWindowRect(window, out rect)
                    || rect.right <= rect.left || rect.bottom <= rect.top) return true;
            var name = new StringBuilder(128);
            GetClassName(window, name, name.Capacity);
            if (name.ToString() != "Chrome_WidgetWin_1") return true;
            var title = new StringBuilder(512);
            GetWindowText(window, title, title.Capacity);
            result.windows.Add(new Window { hwnd = window.ToInt64(), pid = pid, title = title.ToString(),
                left = rect.left, top = rect.top, right = rect.right, bottom = rect.bottom });
            return true;
        }, IntPtr.Zero);
        return result;
    }

    private static bool Ready(Snapshot state, string phase) {
        switch (phase) {
            case "parent": return state.owners.Count == 1 && state.windows.Count == 1;
            case "child": return state.owners.Count == 2 && state.windows.Count == 2;
            case "hidden": return state.owners.Count == 2 && state.headless.Count == 1 && state.windows.Count == 1;
            case "closed": return state.owners.Count == 0;
            case "snapshot": return true;
            default: throw new ArgumentException("Unknown window phase: " + phase);
        }
    }

    private static void Main(string[] args) {
        var root = Path.GetFullPath(args[0]).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        var clock = Stopwatch.StartNew();
        Snapshot state = Read(root);
        while (!Ready(state, args[1]) && clock.Elapsed.TotalSeconds < 60) {
            Thread.Sleep(750);
            state = Read(root);
        }
        Console.OutputEncoding = new UTF8Encoding(false);
        Console.WriteLine(new JavaScriptSerializer().Serialize(state));
    }
}
