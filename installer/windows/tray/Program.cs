using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace BooBooHome.Tray
{
    /// <summary>
    /// BooBooHome's icon by the clock: opens it, and does the few jobs that belong on the server itself.
    /// Jobs that need an administrator run scripts\tools.ps1, after Windows asks for permission.
    /// </summary>
    internal static class Program
    {
        private const string Address = "http://localhost:8099";
        private const string Title = "BooBooHome";
        private static NotifyIcon icon;
        private static ToolStripMenuItem state;
        private static bool working;

        [STAThread]
        private static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            var job = args.Length > 0 ? args[0] : "";
            // For the installer's own test: starts, checks the server answers, and stops.
            if (job == "--check") return Answers() ? 0 : 1;
            if (job == "--setup") { RunTool("setup", null); return 0; }
            if (job == "--phones") { RunTool("phones-on", null); return 0; }
            if (job == "--unlock") { Unlock(); return 0; }

            bool first;
            using (new Mutex(true, "BooBooHomeTray", out first))
            {
                if (!first) { if (job != "--start") Open(Address); return 0; }
                using (var stream = typeof(Program).Assembly.GetManifestResourceStream("booboohome.ico"))
                using (icon = new NotifyIcon())
                using (var timer = new System.Windows.Forms.Timer())
                {
                    icon.Icon = new Icon(stream, SystemInformation.SmallIconSize);
                    icon.Text = Title;
                    icon.ContextMenuStrip = Menu();
                    icon.DoubleClick += delegate { Open(Address); };
                    icon.Visible = true;
                    timer.Interval = 15000;
                    timer.Tick += delegate { Check(); };
                    timer.Start();
                    Check();
                    Application.Run();
                    icon.Visible = false;
                }
            }
            return 0;
        }

        private static ContextMenuStrip Menu()
        {
            var menu = new ContextMenuStrip();
            state = new ToolStripMenuItem("Checking…") { Enabled = false };
            menu.Items.Add(state);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Open BooBooHome", null, delegate { Open(Address); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Turn on phone access", null, delegate { RunTool("phones-on", null); });
            menu.Items.Add("Turn off phone access", null, delegate { RunTool("phones-off", null); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("I'm locked out", null, delegate { Unlock(); });
            menu.Items.Add("Restart BooBooHome", null, delegate { RunTool("restart", null); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Hide this icon (BooBooHome keeps running)", null, delegate { Application.Exit(); });
            return menu;
        }

        private static bool Answers()
        {
            try
            {
                var request = (HttpWebRequest)WebRequest.Create(Address + "/api/health");
                request.Timeout = 5000;
                request.Proxy = null;
                using (var response = (HttpWebResponse)request.GetResponse()) return response.StatusCode == HttpStatusCode.OK;
            }
            catch (WebException) { return false; }
        }

        private static async void Check()
        {
            var up = await Task.Run(() => Answers());
            if (state.IsDisposed) return;
            state.Text = up ? "BooBooHome is running" : "BooBooHome isn't answering";
            icon.Text = state.Text;
        }

        private static void Open(string url)
        {
            // Only web addresses, whatever the result file says.
            if (!url.StartsWith("http://localhost:", StringComparison.Ordinal) && !url.StartsWith("https://", StringComparison.Ordinal)) return;
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
            catch (Win32Exception error) { Say("Couldn't open your web browser. Go to " + url + "\r\n\r\n" + error.Message, true); }
        }

        private static void Say(string message, bool problem)
        {
            MessageBox.Show(message, Title, MessageBoxButtons.OK, problem ? MessageBoxIcon.Warning : MessageBoxIcon.Information);
        }

        private static void Unlock()
        {
            using (var form = new Form { Text = Title, FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false, StartPosition = FormStartPosition.CenterScreen, Font = new Font("Segoe UI", 10f), AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Padding = new Padding(16) })
            using (var layout = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, AutoSize = true, WrapContents = false })
            {
                var name = new TextBox { Width = 320 };
                var ok = new Button { Text = "Continue", DialogResult = DialogResult.OK, AutoSize = true };
                layout.Controls.Add(new Label { Text = "Which username is locked out?", AutoSize = true });
                layout.Controls.Add(name);
                layout.Controls.Add(ok);
                form.Controls.Add(layout);
                form.AcceptButton = ok;
                if (form.ShowDialog() != DialogResult.OK) return;
                var username = name.Text.Trim();
                foreach (var c in username)
                {
                    if (!char.IsLetterOrDigit(c) && "._@+-".IndexOf(c) < 0) { Say("Usernames only have letters, numbers, dots and dashes.", true); return; }
                }
                if (username.Length > 0) RunTool("unlock", username);
            }
        }

        private static async void RunToolAsync(string action, string username, string script, string result)
        {
            try
            {
                var arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + script + "\" -Action " + action + " -ResultFile \"" + result + "\"" + (username == null ? "" : " -Username \"" + username + "\"");
                var powershell = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "WindowsPowerShell\\v1.0\\powershell.exe");
                using (var process = Process.Start(new ProcessStartInfo(powershell, arguments) { UseShellExecute = true, Verb = "runas", WindowStyle = ProcessWindowStyle.Hidden }))
                {
                    await Task.Run(() => process.WaitForExit());
                }
                Show(result);
            }
            catch (Win32Exception)
            {
                Say("Windows needs your permission for that, so nothing was changed.", true);
            }
            finally
            {
                working = false;
                try { File.Delete(result); } catch (IOException) { } catch (UnauthorizedAccessException) { }
            }
        }

        private static void Show(string result)
        {
            var lines = File.Exists(result) ? File.ReadAllText(result).Replace("\r\n", "\n").TrimEnd('\n').Split('\n') : new string[0];
            if (lines.Length < 2) { Say("That didn't finish. Try again.", true); return; }
            // The message can be several lines; an address to open, if there is one, is the last.
            var last = lines[lines.Length - 1];
            var url = lines.Length > 2 && (last.StartsWith("http://localhost:", StringComparison.Ordinal) || last.StartsWith("https://", StringComparison.Ordinal)) ? last : null;
            var message = string.Join("\r\n", lines, 1, lines.Length - 1 - (url == null ? 0 : 1)).Trim();
            if (message.Length > 0) Say(message, lines[0] != "ok");
            if (url != null) Open(url);
        }

        /// <summary>From the menu this carries on in the background; from a shortcut it waits until it's done.</summary>
        private static void RunTool(string action, string username)
        {
            if (working) return;
            working = true;
            var script = Path.GetFullPath(Path.Combine(Application.StartupPath, "..\\scripts\\tools.ps1"));
            var result = Path.Combine(Path.GetTempPath(), "booboohome-" + Guid.NewGuid().ToString("N") + ".txt");
            RunToolAsync(action, username, script, result);
            if (icon != null) return;
            while (working) { Application.DoEvents(); Thread.Sleep(50); }
        }
    }
}
