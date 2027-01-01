using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace BooBooHome.Tray
{
    /// <summary>
    /// BooBooHome's icon by the clock, and its window (MainWindow.cs).
    /// Jobs that need an administrator run scripts\tools.ps1, after Windows asks for permission.
    /// </summary>
    internal static class Program
    {
        private const string Title = "BooBooHome";
        private const string Settings = @"Software\BooBooHome";
        private static NotifyIcon icon;
        private static ToolStripMenuItem state;
        private static MainWindow window;
        private static bool working, looking;
        private static string told;

        [STAThread]
        private static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            var job = args.Length > 0 ? args[0] : "";
            // For the build: does the server answer, and pictures of the window with made-up details.
            if (job == "--check") return Server.Look() != null ? 0 : 1;
            if (job == "--pictures") return Pictures.Take(args[1], Picture("booboohome.ico"), Picture("logo.png"));
            if (job == "--setup") { RunTool("setup", null, null); return 0; }
            if (job == "--phones") { RunTool("phones-on", null, null); return 0; }
            if (job == "--unlock") { Unlock(); return 0; }
            // "--start" is Windows starting it when someone signs in: only the icon, no window.
            var quiet = job == "--start";
            if (quiet && !IconAtSignIn) return 0;

            bool first;
            using (new Mutex(true, "BooBooHomeTray", out first))
            using (var show = new EventWaitHandle(false, EventResetMode.AutoReset, "BooBooHomeTrayShow"))
            {
                if (!first) { if (!quiet) show.Set(); return 0; }
                using (var stream = Picture("booboohome.ico"))
                using (var large = Picture("booboohome.ico"))
                using (icon = new NotifyIcon())
                using (var timer = new System.Windows.Forms.Timer())
                {
                    window = new MainWindow(new Icon(large), Image.FromStream(Picture("logo.png"))) { Refreshed = Check };
                    window.Tool = delegate(string action, Action done) { RunTool(action, null, done); };
                    window.PickFolder = PickFolder;
                    // As base64, so no name can be read as anything else by the script.
                    window.LoginTool = delegate(string what, Action<string> got, Action done) { RunTool("logins", null, done, " -Job " + Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(what)), got); };
                    var handle = window.Handle; // so other threads can reach it before it's first shown
                    icon.Icon = new Icon(stream, SystemInformation.SmallIconSize);
                    icon.Text = Title;
                    icon.ContextMenuStrip = Menu();
                    icon.DoubleClick += delegate { ShowWindow(null); };
                    icon.BalloonTipClicked += delegate { ShowWindow(told == null ? null : "Updates"); };
                    icon.Visible = true;
                    var waiting = ThreadPool.RegisterWaitForSingleObject(show, delegate { window.BeginInvoke((Action)delegate { ShowWindow(null); }); }, null, -1, false);
                    timer.Interval = 4000;
                    timer.Tick += delegate { timer.Interval = window.Visible ? 4000 : 15000; Check(); };
                    timer.Start();
                    Check();
                    if (!quiet) ShowWindow(null);
                    Application.Run();
                    waiting.Unregister(null);
                    icon.Visible = false;
                }
            }
            return 0;
        }

        private static Stream Picture(string name) { return typeof(Program).Assembly.GetManifestResourceStream(name); }

        /// <summary>Whether the icon comes up when this person signs in. (The server starts with the computer either way.)</summary>
        public static bool IconAtSignIn
        {
            get { using (var key = Registry.CurrentUser.OpenSubKey(Settings)) return key == null || !"no".Equals(key.GetValue("IconAtSignIn")); }
            set { using (var key = Registry.CurrentUser.CreateSubKey(Settings)) key.SetValue("IconAtSignIn", value ? "yes" : "no"); }
        }

        private static ContextMenuStrip Menu()
        {
            var menu = new ContextMenuStrip();
            state = new ToolStripMenuItem("Checking...") { Enabled = false };
            menu.Items.Add(state);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Open BooBooHome", null, delegate { Open(Server.Address); });
            menu.Items.Add("Server window", null, delegate { ShowWindow(null); });
            menu.Items.Add("Check for updates", null, delegate { ShowWindow("Updates"); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Close this icon (BooBooHome keeps running)", null, delegate { window.ReallyClose = true; Application.Exit(); });
            menu.Items[2].Font = new Font(menu.Font, FontStyle.Regular);
            return menu;
        }

        private static void ShowWindow(string page)
        {
            if (page != null) window.Go(page);
            window.Show();
            if (window.WindowState == FormWindowState.Minimized) window.WindowState = FormWindowState.Normal;
            window.Activate();
            Check();
        }

        /// <summary>The first time the window is closed, says where it went.</summary>
        public static void StillHere()
        {
            using (var key = Registry.CurrentUser.CreateSubKey(Settings))
            {
                if (key.GetValue("ToldAboutIcon") != null) return;
                key.SetValue("ToldAboutIcon", "yes");
            }
            icon.ShowBalloonTip(8000, "BooBooHome is still running", "Double-click its icon by the clock to open this window again.", ToolTipIcon.None);
        }

        private static async void Check()
        {
            if (looking) return;
            looking = true;
            var info = await Task.Run(() => Server.Look());
            looking = false;
            if (window.IsDisposed) return;
            window.Show(info);
            state.Text = info == null ? "BooBooHome isn't answering" : info.Updating ? "BooBooHome is updating" : "BooBooHome is running";
            icon.Text = state.Text;
            if (info == null) return;
            // Once for each new version, and once after an update has just finished.
            if (told == null && info.UpdateState == "done" && !info.UpdateReady && info.UpdateAt > DateTime.Now.AddMinutes(-5) && !window.Visible)
            {
                told = info.Version;
                icon.ShowBalloonTip(8000, "BooBooHome has been updated", "This computer now has version " + info.Version + ".", ToolTipIcon.None);
            }
            else if (info.UpdateReady && !info.Updating && told != info.Latest)
            {
                told = info.Latest;
                if (!window.Visible) icon.ShowBalloonTip(8000, "BooBooHome " + info.Latest + " is ready", "Click here to update.", ToolTipIcon.None);
            }
        }

        public static void Open(string url)
        {
            // Only web addresses, whatever a result file says.
            if (!url.StartsWith("http://localhost:", StringComparison.Ordinal) && !url.StartsWith("https://", StringComparison.Ordinal)) return;
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
            catch (Win32Exception error) { Say("Couldn't open your web browser. Go to " + url + "\r\n\r\n" + error.Message, true); }
        }

        public static void OpenFolder(string folder)
        {
            if (!Directory.Exists(folder)) { Say("That folder isn't there just now, or Windows won't let you open it: " + folder, true); return; }
            try { Process.Start(new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"), "\"" + folder.TrimEnd('\\') + "\"") { UseShellExecute = false }); }
            catch (Win32Exception error) { Say("Couldn't open it. " + error.Message, true); }
        }

        public static void Say(string message, bool problem)
        {
            MessageBox.Show(message, Title, MessageBoxButtons.OK, problem ? MessageBoxIcon.Warning : MessageBoxIcon.Information);
        }

        /// <summary>A new login: a name and what they can use, as the two parts of an array. Null when they changed their mind.</summary>
        public static string[] AskNewLogin(Form owner)
        {
            using (var form = new Form { Text = "Add someone", FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false, ShowInTaskbar = false, StartPosition = FormStartPosition.CenterParent, Font = new Font("Segoe UI", 10f), AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Padding = new Padding(16) })
            using (var layout = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, AutoSize = true, WrapContents = false })
            {
                var name = new TextBox { Width = 320, MaxLength = 40, AccessibleName = "Their name" };
                var member = new RadioButton { Text = "Calendar and photos", AutoSize = true, Checked = true };
                var admin = new RadioButton { Text = "Everything, including settings", AutoSize = true };
                var ok = new Button { Text = "Make their link", DialogResult = DialogResult.OK, AutoSize = true, Enabled = false };
                name.TextChanged += delegate { ok.Enabled = name.Text.Trim().Length > 0; };
                layout.Controls.AddRange(new Control[] { new Label { Text = "Their name", AutoSize = true }, name, new Label { Text = "They can use", AutoSize = true, Margin = new Padding(3, 12, 3, 0) }, member, admin, ok });
                form.Controls.Add(layout);
                form.AcceptButton = ok;
                return form.ShowDialog(owner) == DialogResult.OK ? new[] { name.Text.Trim(), admin.Checked ? "admin" : "member" } : null;
            }
        }

        public static bool Sure(string question)
        {
            return MessageBox.Show(window, question, Title, MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes;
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
                if (username.Length > 0) RunTool("unlock", username, null);
            }
        }

        /// <summary>Asks for a folder, then has the tool make the photos folder in it.</summary>
        private static void PickFolder(string action, string question, Action done)
        {
            using (var pick = new FolderBrowserDialog { Description = question, ShowNewFolderButton = true, RootFolder = Environment.SpecialFolder.MyComputer })
            {
                if (pick.ShowDialog(window) != DialogResult.OK) { if (done != null) done(); return; }
                // As base64, so no folder name can be read as anything else by the script.
                var folder = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(pick.SelectedPath));
                var me = System.Security.Principal.WindowsIdentity.GetCurrent().User.Value;
                RunTool(action, null, done, " -Folder " + folder + " -User " + me);
            }
        }

        private static async void RunToolAsync(string action, string username, string script, string result, Action done, string more, Action<string> got)
        {
            try
            {
                var arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + script + "\" -Action " + action + " -ResultFile \"" + result + "\"" + (username == null ? "" : " -Username \"" + username + "\"") + more;
                var powershell = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "WindowsPowerShell\\v1.0\\powershell.exe");
                using (var process = Process.Start(new ProcessStartInfo(powershell, arguments) { UseShellExecute = true, Verb = "runas", WindowStyle = ProcessWindowStyle.Hidden }))
                {
                    await Task.Run(() => process.WaitForExit());
                }
                Show(result, got);
            }
            catch (Win32Exception)
            {
                Say("Windows needs your permission for that, so nothing was changed.", true);
            }
            finally
            {
                working = false;
                if (done != null) done();
                try { File.Delete(result); } catch (IOException) { } catch (UnauthorizedAccessException) { }
            }
        }

        private static void Show(string result, Action<string> got)
        {
            var lines = File.Exists(result) ? File.ReadAllText(result).Replace("\r\n", "\n").TrimEnd('\n').Split('\n') : new string[0];
            if (lines.Length < 2) { Say("That didn't finish. Try again.", true); return; }
            if (got != null && lines[0] == "ok") { got(lines[1]); return; }
            // The message can be several lines; an address to open, if there is one, is the last.
            var last = lines[lines.Length - 1];
            var url = lines.Length > 2 && (last.StartsWith("http://localhost:", StringComparison.Ordinal) || last.StartsWith("https://", StringComparison.Ordinal)) ? last : null;
            var message = string.Join("\r\n", lines, 1, lines.Length - 1 - (url == null ? 0 : 1)).Trim();
            if (message.Length > 0) Say(message, lines[0] != "ok");
            if (url != null) Open(url);
        }

        /// <summary>From the menu this carries on in the background; from a shortcut it waits until it's done.</summary>
        private static void RunTool(string action, string username, Action done, string more = "", Action<string> got = null)
        {
            if (working) { if (done != null) done(); return; }
            working = true;
            var script = Path.GetFullPath(Path.Combine(Application.StartupPath, "..\\scripts\\tools.ps1"));
            var result = Path.Combine(Path.GetTempPath(), "booboohome-" + Guid.NewGuid().ToString("N") + ".txt");
            RunToolAsync(action, username, script, result, done, more, got);
            if (icon != null) return;
            while (working) { Application.DoEvents(); Thread.Sleep(50); }
        }
    }
}
