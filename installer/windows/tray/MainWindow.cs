using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace BooBooHome.Tray
{
    /// <summary>BooBooHome's window on the server. Closing it leaves the icon by the clock, and BooBooHome, running.</summary>
    internal sealed class MainWindow : Form
    {
        private readonly Panel side = new Panel { BackColor = Theme.Side }, host = new Panel { BackColor = Theme.Page, AutoScroll = true };
        private readonly Dictionary<string, NavItem> nav = new Dictionary<string, NavItem>();
        private readonly Image logo;
        private readonly Push open;
        private Stack page;
        private string name = "Home", drawn = "", busy;
        private ServerInfo info;
        private bool known;
        private LoginList logins; // only while the Logins page is open
        private int loginsRead;
        /// <summary>Runs one of the jobs that need an administrator, then calls back.</summary>
        public Action<string, Action> Tool = delegate { };
        public Action<string, string, Action> PickFolder = delegate { };
        /// <summary>A job on the logins: what to do, who gets the answer, and what to do when it's over either way.</summary>
        public Action<string, Action<string>, Action> LoginTool = delegate { };
        public Action Refreshed = delegate { };
        public bool ReallyClose;

        public MainWindow(Icon icon, Image logo)
        {
            this.logo = logo;
            Text = "BooBooHome";
            Icon = icon;
            BackColor = Theme.Page;
            ForeColor = Theme.Text;
            Font = Theme.Font(9.5f);
            AutoScaleMode = AutoScaleMode.None;
            ClientSize = new Size(Theme.S(980), Theme.S(660));
            MinimumSize = new Size(Theme.S(640), Theme.S(610));
            StartPosition = FormStartPosition.CenterScreen;
            Controls.Add(host);
            Controls.Add(side);
            side.Paint += PaintBrand;
            var y = Theme.S(84);
            foreach (var item in new[] { "Home|\uE80F|", "Phones|\uE8EA|CONNECT", "Kitchen screen|\uE7F4|", "Photos|\uEB9F|", "Updates|\uE72C|KEEP SAFE", "Backups|\uE74E|", "Logins|\uE77B|SERVER", "Settings|\uE713|" })
            {
                var parts = item.Split('|');
                if (parts[2].Length > 0)
                {
                    side.Controls.Add(new Words(parts[2], 7.4f, Theme.Quiet, true) { Bounds = new Rectangle(Theme.S(26), y + Theme.S(12), Theme.S(180), Theme.S(18)) });
                    y += Theme.S(34);
                }
                var target = parts[0];
                var button = new NavItem(target, parts[1], delegate { Go(target); }) { Bounds = new Rectangle(Theme.S(12), y, Theme.S(210), Theme.S(36)) };
                nav[target] = button;
                side.Controls.Add(button);
                y += Theme.S(39);
            }
            open = new Push("Open BooBooHome", Look.Main, delegate { Program.Open(Server.Address); }) { Width = Theme.S(210) };
            side.Controls.Add(open);
            Resize += delegate { Arrange(); };
            FormClosing += delegate(object sender, FormClosingEventArgs e)
            {
                if (ReallyClose || e.CloseReason != CloseReason.UserClosing) return;
                e.Cancel = true;
                logins = null;
                loginsRead++;
                Hide();
                Program.StillHere();
            };
            HandleCreated += delegate { Theme.Darken(this, host); };
            Go("Home");
        }

        private void PaintBrand(object sender, PaintEventArgs e)
        {
            e.Graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
            e.Graphics.DrawImage(logo, new Rectangle(Theme.S(20), Theme.S(22), Theme.S(38), Theme.S(38)));
            TextRenderer.DrawText(e.Graphics, "BooBooHome", Theme.Font(12.5f, true), new Point(Theme.S(66), Theme.S(20)), Color.White, TextFormatFlags.NoPadding);
            TextRenderer.DrawText(e.Graphics, "SERVER", Theme.Font(7.8f), new Point(Theme.S(67), Theme.S(44)), Theme.Lilac, TextFormatFlags.NoPadding);
            using (var pen = new Pen(Theme.Line)) e.Graphics.DrawLine(pen, side.Width - 1, 0, side.Width - 1, side.Height);
        }

        private void Arrange()
        {
            if (ClientSize.Width < 10) return;
            side.SetBounds(0, 0, Theme.S(235), ClientSize.Height);
            open.Location = new Point(Theme.S(12), side.Height - open.Height - Theme.S(18));
            host.SetBounds(side.Width, 0, ClientSize.Width - side.Width, ClientSize.Height);
            if (page == null) return;
            var margin = Theme.S(33);
            var width = Math.Min(Theme.S(690), host.Width - 2 * margin - SystemInformation.VerticalScrollBarWidth);
            var at = host.AutoScrollPosition;
            page.SetBounds(margin + at.X, Theme.S(30) + at.Y, width, page.Arrange(width) + Theme.S(30));
        }

        public void Go(string to)
        {
            if (to != "Logins") logins = null;
            name = to;
            foreach (var item in nav) item.Value.Chosen = item.Key == to;
            drawn = "";
            host.AutoScrollPosition = Point.Empty;
            Draw();
        }

        /// <summary>What the server just said, or null when it isn't answering.</summary>
        public void Show(ServerInfo now)
        {
            // While it updates it goes away for a moment; the last thing it said is still the truth.
            if (now != null || info == null || !info.Updating) info = now;
            known = true;
            Draw();
        }

        /// <summary>Redraws the page, only when something on it has changed.</summary>
        private void Draw()
        {
            nav["Updates"].Badge = info != null && info.UpdateReady;
            var state = name + busy + known + loginsRead + (info == null ? "" : info.Raw) + DateTime.Now.ToString("yyyyMMddHH") + DateTime.Now.Minute / 5;
            if (state == drawn) return;
            drawn = state;
            var focus = page == null || page.ContainsFocus ? ActiveControl as Push : null;
            var at = host.AutoScrollPosition;
            host.SuspendLayout();
            var old = page;
            page = new Stack(0, 16, Make());
            page.BackColor = Theme.Page;
            host.Controls.Add(page);
            if (old != null) { host.Controls.Remove(old); old.Dispose(); }
            Arrange();
            host.ResumeLayout();
            host.AutoScrollPosition = new Point(-at.X, -at.Y);
            if (focus != null) Refocus(page, focus.Text);
        }
        private static bool Refocus(Control within, string text)
        {
            foreach (Control c in within.Controls)
            {
                if (c is Push && c.Text == text) { c.Select(); return true; }
                if (Refocus(c, text)) return true;
            }
            return false;
        }

        /* ---- Pieces ---- */
        private static Words Title(string text) { return new Words(text, 19f, Color.White, true); }
        private static Words Head(string text) { return new Words(text, 11.5f, Color.White, true); }
        private static Words Say(string text) { return new Words(text, 9.5f, Theme.Text); }
        private static Words Soft(string text) { return new Words(text, 9f, Theme.Quiet); }
        private static Row State(bool good, string text, Color? colour = null) { return new Row(new Dot(good ? Theme.Good : colour ?? Theme.Quiet), new Words(text, 15f, Color.White, true)); }
        private static CardBox Tile(string label, bool good, string text, string about, Color? colour = null, Action click = null)
        {
            return new CardBox(Theme.Card, Theme.Line, null, click, new Words(label, 7.6f, Theme.Quiet, true), State(good, text, colour), Soft(about));
        }
        private static string Ago(DateTime then)
        {
            var gap = DateTime.Now - then;
            if (gap.TotalMinutes < 5) return "just now";
            if (gap.TotalMinutes < 60) return (int)gap.TotalMinutes + " minutes ago";
            if (gap.TotalHours < 24) return Count((int)gap.TotalHours, "hour") + " ago";
            return Count((int)gap.TotalDays, "day") + " ago";
        }
        private static string Count(int n, string what) { return n + " " + what + (n == 1 ? "" : "s"); }
        private static string UpFor(DateTime since)
        {
            var gap = DateTime.Now - since;
            return gap.TotalHours < 1 ? "just started" : "up " + (gap.TotalHours < 24 ? Count((int)gap.TotalHours, "hour") : Count((int)gap.TotalDays, "day"));
        }
        /// <summary>A backup's date, as it's said out loud.</summary>
        private static string Day(string date)
        {
            DateTime day;
            if (!DateTime.TryParse(date, out day)) return "None yet";
            return day.Date == DateTime.Today ? "Today" : day.Date == DateTime.Today.AddDays(-1) ? "Yesterday" : day.ToString("d MMMM");
        }
        private Push Job(string label, Look look, Action work) { return new Push(busy == label ? "Working..." : label, look, work) { Enabled = busy == null }; }
        private Push ToolJob(string label, Look look, string action)
        {
            return Job(label, look, delegate
            {
                busy = label;
                Draw();
                Tool(action, delegate { busy = null; Draw(); Refreshed(); });
            });
        }
        /// <summary>Asks the server for something, off the window's thread, and says so if it can't.</summary>
        private Push AskJob(string label, Look look, string job, string done)
        {
            return Job(label, look, async delegate
            {
                busy = label;
                Draw();
                var problem = await Task.Run(() => Server.Do(job));
                busy = null;
                Draw();
                Refreshed();
                if (problem != null) Program.Say(problem, true);
                else if (done != null) Program.Say(done, false);
            });
        }
        private Push Copy(string text, string label = "Copy address")
        {
            return new Push(label, Look.Main, delegate
            {
                try { Clipboard.SetText(text); }
                catch (System.Runtime.InteropServices.ExternalException) { Program.Say("Couldn't copy it. It is: " + text, true); }
            });
        }

        /* ---- Pages ---- */
        private Control[] Make()
        {
            if (!known) return new Control[] { Title(name), Soft("Looking for BooBooHome on this computer...") };
            if (info == null && name != "Settings")
            {
                return new Control[] { Title(name), new CardBox(Theme.WarnCard, Theme.WarnLine, Theme.Warn, null, new Words("NEEDS ATTENTION", 7.6f, Theme.Warn, true), Head("BooBooHome isn't answering"), Soft("If the computer has just started, give it a minute. If not, restart BooBooHome."), new Row(ToolJob("Restart BooBooHome", Look.Main, "restart"))) };
            }
            switch (name)
            {
                case "Phones": return Phones();
                case "Kitchen screen": return Kitchen();
                case "Photos": return Photos();
                case "Updates": return Updates();
                case "Backups": return Backups();
                case "Logins": return Logins();
                case "Settings": return Settings();
                default: return Home();
            }
        }

        private Control[] Home()
        {
            var needs = new List<Control>();
            if (info.Updating) needs.Add(new Stack(0, 2, Head("Updating"), Soft(info.UpdateMessage + " It goes off for a minute or two, then comes back by itself.")));
            else if (info.UpdateReady) needs.Add(new Beside(new Stack(0, 2, Head("Version " + info.Latest + " is ready"), Soft("Everything you have is kept, and backed up first.")), new Push("See update", Look.Plain, delegate { Go("Updates"); })));
            if (info.SetupNeeded) needs.Add(new Beside(new Stack(0, 2, Head("Make the first login"), Soft("Have your phone's authenticator app ready.")), ToolJob("Set up BooBooHome", Look.Main, "setup")));
            else if (info.PublicAddress == null) needs.Add(new Beside(new Stack(0, 2, Head("Phones can't connect yet"), Soft("Turn on phone access to use BooBooHome from your phones.")), new Push("Set up phones", Look.Plain, delegate { Go("Phones"); })));
            if (info.TohyeeProblem != null) needs.Add(new Stack(0, 2, Head("Tohyee's calendar"), Soft(info.TohyeeProblem)));
            var photos = info.Photos;
            var worry = photos.Problem ?? (photos.Low ? "The drive your photos are on is nearly full: " + Room(photos.Free) + " left." : photos.CopyProblem);
            if (worry != null) needs.Add(new Beside(new Stack(0, 2, Head("Photos"), Soft(worry)), new Push("See photos", Look.Plain, delegate { Go("Photos"); })));
            foreach (var item in needs) item.BackColor = Theme.WarnCard;
            CardBox attention = null;
            if (needs.Count > 0)
            {
                needs.Insert(0, new Words("NEEDS ATTENTION", 7.6f, Theme.Warn, true));
                attention = new CardBox(Theme.WarnCard, Theme.WarnLine, Theme.Warn, null, needs.ToArray());
            }
            var seen = info.Screens == 0 ? "Link it from your phone" : "Last seen " + Ago(info.ScreenSeenAt);
            return new Control[]
            {
                new Stack(0, 6, Title("Home"), new Row(new Dot(Theme.Good), new Words("Running  ·  v" + info.Version + "  ·  " + UpFor(info.StartedAt), 9.2f, Theme.Quiet))),
                attention,
                new Tiles(
                    Tile("PHONES", info.PublicAddress != null, info.PublicAddress != null ? "On" : "Off", info.PublicAddress != null ? info.PublicAddress.Replace("https://", "") : "Not turned on yet", null, delegate { Go("Phones"); }),
                    Tile("KITCHEN SCREEN", info.Screens > 0, info.Screens == 0 ? "Not linked" : info.Screens == 1 ? "Linked" : info.Screens + " linked", seen, null, delegate { Go("Kitchen screen"); }),
                    Tile("LAST BACKUP", info.LastBackup != null, Day(info.LastBackup), "Every day, kept for two weeks", null, delegate { Go("Backups"); }),
                    Tile("TOHYEE CALENDAR", info.TohyeeLinked && info.TohyeeProblem == null, info.TohyeeLinked ? "Linked" : "Not linked", info.TohyeeLinked ? (info.TohyeeProblem == null ? "Both show the same calendar" : "Not answering just now") : "Link it from your phone, under More", info.TohyeeProblem == null ? (Color?)null : Theme.Warn)),
            };
        }

        private Control[] Phones()
        {
            if (info.PublicAddress == null)
            {
                return new Control[] { Title("Phones"), Soft("Use BooBooHome from your phones, at home or away."), new CardBox(State(false, "Off"), Say("This uses the Tailscale that's already on this computer for Tohyee. Your phones don't need Tailscale. Tohyee's own address isn't touched."), new Row(ToolJob("Turn on phone access", Look.Main, "phones-on"))) };
            }
            var details = new Stack(0, 10, State(true, "On"), new Words("YOUR PHONE ADDRESS", 7.6f, Theme.Quiet, true), new CodeChip(info.PublicAddress, 11.2f), Soft("Scan the code with your phone's camera, or type the address into its browser. Add it to your home screen to open it like an app."),
                new Row(Copy(info.PublicAddress), new Push("Open", Look.Plain, delegate { Program.Open(info.PublicAddress); }), ToolJob("Turn off", Look.Danger, "phones-off"))) { BackColor = Theme.Card };
            return new Control[]
            {
                Title("Phones"), Soft("Use BooBooHome from your phones, at home or away."),
                new CardBox(info.Qr == null ? (Control)details : new Beside(details, new Qr(info.Qr)) { BackColor = Theme.Card }),
                new CardBox(Head("Adding someone"), Say("Make a link for their phone. It works once, so only give it to them."), new Row(new Push("Go to Logins", Look.Plain, delegate { Go("Logins"); }))),
            };
        }

        private Control[] Kitchen()
        {
            var steps = new List<Control> { Head(info.Screens > 0 ? "Link another screen" : "Link the kitchen screen"), Say("1. In the screen's web browser, open:") };
            foreach (var address in info.ScreenAddresses) steps.Add(new CodeChip(address, 11.2f));
            if (info.ScreenAddresses.Length == 0) steps.Add(new Words("This computer doesn't seem to be on your home network. Check its Wi-Fi or cable.", 9.5f, Theme.Warn));
            steps.Add(Say("2. The screen shows a code. In BooBooHome on your phone, open More, then Kitchen screen, and type it in."));
            if (info.ScreenAddresses.Length > 0) steps.Add(new Row(Copy(info.ScreenAddresses[0])));
            return new Control[]
            {
                Title("Kitchen screen"), Soft("The screen on the wall. It works on your home network only, and can't reach logins or settings."),
                new CardBox(State(info.Screens > 0, info.Screens == 0 ? "Not linked yet" : info.Screens == 1 ? "Linked" : info.Screens + " linked"), Soft(info.Screens == 0 ? "Nothing has been linked." : "Last seen " + Ago(info.ScreenSeenAt) + ".")),
                new CardBox(steps.ToArray()),
            };
        }

        private static string Room(double bytes) { return bytes >= 1e12 ? (bytes / 1e12).ToString("0.0") + " TB" : (bytes / 1e9).ToString("0") + " GB"; }
        private Push Choose(string words, Look look, string action, string question)
        {
            Push button = null;
            button = new Push(words, look, delegate { button.Enabled = false; PickFolder(action, question, delegate { if (!button.IsDisposed) button.Enabled = true; Refreshed(); }); });
            return button;
        }
        private Control[] Photos()
        {
            var p = info.Photos;
            const string where = "Where should photos go? BooBooHome makes its own folder inside the one you pick.";
            const string second = "Where should the second copy go? Pick a different drive from your photos.";
            if (!p.Chosen)
            {
                return new Control[]
                {
                    Title("Photos"), Soft("Keep your photos on this computer, and send them from your phones."),
                    new CardBox(State(false, p.Moving != null ? "Setting up" : "No place chosen yet"), p.Problem == null ? null : new Words(p.Problem, 9.5f, Theme.Warn), Say("Pick a drive or folder with plenty of room. BooBooHome makes Work, Personal and Frame folders inside it."), new Row(Choose("Choose a place", Look.Main, "photos-place", where))),
                };
            }
            var count = p.Personal.ToString("N0") + " in Personal, " + p.Work.ToString("N0") + " in Work, " + p.Frame.ToString("N0") + " on the frame.";
            var used = p.Total > 0 ? Math.Max(0.0, Math.Min(1.0, (p.Total - p.Free) / p.Total)) : 0.0;
            return new Control[]
            {
                Title("Photos"), Soft("You can open these folders in Windows and copy photos straight in. They show on your phones within five minutes."),
                new CardBox(new Words("YOUR PHOTOS", 7.6f, Theme.Quiet, true), State(p.Problem == null, p.Moving != null ? "Moving, " + p.Moving : p.Problem == null ? count : "Needs a look"), p.Problem == null ? null : new Words(p.Problem, 9.5f, Theme.Warn), new CodeChip(p.Place, 10.2f),
                    p.Total > 0 ? (Control)new Words(Room(p.Free) + " free of " + Room(p.Total), 9.2f, p.Low ? Theme.Warn : Theme.Quiet) : null,
                    p.Total > 0 ? (Control)new Meter(used, p.Low ? Theme.Warn : Theme.Lilac) : null,
                    p.Before == null ? null : Soft("The ones from before are still in " + p.Before + ". Once you've checked the new place, you can delete that folder."),
                    new Row(new Push("Open the folder", Look.Main, delegate { Program.OpenFolder(p.Place); }), AskJob("Look for new ones", Look.Plain, "photos-look", null), Choose("Move somewhere else", Look.Plain, "photos-place", where))),
                p.CopyPlace == null
                    ? new CardBox(Theme.WarnCard, Theme.WarnLine, Theme.Warn, null, new Words("SECOND COPY", 7.6f, Theme.Warn, true), Head("There's only one copy of your photos"), Soft("If that drive broke, they'd be gone. Pick another drive and BooBooHome copies new ones to it every night."), new Row(Choose("Choose a second place", Look.Main, "photos-copy", second)))
                    : new CardBox(new Words("SECOND COPY", 7.6f, Theme.Quiet, true), State(p.CopyProblem == null && p.CopiedAt > DateTime.MinValue, p.Copying != null ? "Copying, " + p.Copying : p.CopiedAt == DateTime.MinValue ? "Not copied yet" : "Copied " + Ago(p.CopiedAt)), p.CopyProblem == null ? null : new Words(p.CopyProblem, 9.5f, Theme.Warn), new CodeChip(p.CopyPlace, 10.2f),
                        Soft("New photos are copied every night. Ones you delete stay in the copy."), new Row(AskJob("Copy now", Look.Main, "photos-copy", null), Choose("Use a different place", Look.Plain, "photos-copy", second))),
            };
        }

        private Control[] Updates()
        {
            CardBox card;
            if (info.Updating) card = new CardBox(Head("Updating"), Say(info.UpdateMessage ?? ""), Soft("BooBooHome goes off for a minute or two and this window closes. The icon by the clock comes back when it's done."));
            else
            {
                card = new CardBox(
                    Head(info.UpdateReady ? "Version " + info.Latest + " is ready" : info.Latest != null && info.UpdateTrouble == null ? "You're up to date" : "Updates"),
                    info.UpdateReady ? new Words("This computer has version " + info.Version + ".", 9.5f, Theme.Warn, true) : Say("This computer has version " + info.Version + "."),
                    info.UpdateState == "failed" ? new Words(info.UpdateMessage ?? "", 9.5f, Theme.Warn) : null, info.UpdateTrouble != null ? new Words(info.UpdateTrouble, 9.5f, Theme.Warn) : null,
                    new Row(info.UpdateReady ? AskJob("Update now", Look.Main, "update", null) : null, AskJob("Check now", Look.Plain, "check", null), new Push("What's new", Look.Plain, delegate { Program.Open("https://github.com/Willy-nz/BooBooHome/releases"); })));
            }
            return new Control[] { Title("Updates"), Soft("BooBooHome looks for a new version every six hours. Updating backs everything up first, and puts the old version back if the new one doesn't start."), card };
        }

        private Control[] Backups()
        {
            return new Control[]
            {
                Title("Backups"), Soft("The calendar, family and logins are backed up every day and kept for two weeks."),
                new CardBox(new Words("LAST BACKUP", 7.6f, Theme.Quiet, true), State(info.LastBackup != null, Day(info.LastBackup)), new Row(AskJob("Back up now", Look.Main, "backup", "Backed up."))),
                new CardBox(Head("Keep a copy somewhere else"), Say("These backups are on this computer, and leave out photos, which have their own second copy (see Photos). Now and then, copy this folder to another drive:"), new CodeChip(@"C:\ProgramData\BooBooHome\data", 10f), Soft("Windows only lets an administrator open it, because your logins are in there.")),
            };
        }

        /// <summary>What the tool said about the logins.</summary>
        public void ShowLogins(string json)
        {
            var now = Server.ReadLogins(json);
            if (name == "Logins" && Visible) logins = now;
            loginsRead++;
            Draw();
            if (now.Error != null) Program.Say(now.Error, true);
        }
        /// <summary>key says which button is working, as several have the same words on them.</summary>
        private Push LoginJob(string label, Look look, string key, Func<string> ask)
        {
            return new Push(busy == key ? "Working..." : label, look, delegate
            {
                var job = ask();
                if (job == null) return;
                busy = key;
                Draw();
                LoginTool(job, ShowLogins, delegate { busy = null; Draw(); Refreshed(); });
            }) { Enabled = busy == null };
        }
        private Control[] Logins()
        {
            var about = Soft("Who can sign in to BooBooHome. Windows asks for your permission each time, so only someone who runs this computer can see or change them.");
            if (info.SetupNeeded) return new Control[] { Title("Logins"), about, new CardBox(Head("There are no logins yet"), Soft("Have your phone's authenticator app ready."), new Row(ToolJob("Set up BooBooHome", Look.Main, "setup"))) };
            if (logins == null) return new Control[] { Title("Logins"), about, new CardBox(Head("See who has a login"), Say("Then you can add someone, reset a lost password or phone, or remove a login."), new Row(LoginJob("Show logins", Look.Main, "logins", delegate { return Server.LoginJob("list", 0, null, null); }))) };
            var all = new List<Control> { Title("Logins"), about };
            if (logins.Link != null)
            {
                var until = logins.LinkHours >= 48 ? logins.LinkHours / 24 + " days" : logins.LinkHours + " hours";
                var words = new Stack(0, 10, new Words("LINK FOR " + logins.LinkFor.ToUpper(), 7.8f, Theme.Quiet), Head(logins.LinkQr == null ? "Open it on this computer" : "Scan this with their phone's camera"),
                    Soft("It opens a page to pick a password and link an authenticator app. It works once, for " + until + ", so only give it to " + logins.LinkFor + "."),
                    logins.LinkQr == null ? new Words("Phone access is off, so this link only opens here. To use their phone, turn on phone access first, then make a new link.", 9.5f, Theme.Warn) : null,
                    new Row(Copy(logins.Link, "Copy the link"), new Push("Open it here", Look.Plain, delegate { Program.Open(logins.Link); }))) { BackColor = Theme.Card };
                all.Add(new CardBox(logins.LinkQr == null ? (Control)words : new Beside(words, new Qr(logins.LinkQr, "QR code for " + logins.LinkFor + "'s link")) { BackColor = Theme.Card }));
            }
            foreach (var each in logins.Users)
            {
                var user = each;
                var seen = user.SeenAt == DateTime.MinValue ? "Not signed in anywhere" : "Last used " + Ago(user.SeenAt);
                var badge = user.Admin ? new Pill("Admin", Theme.BadgeBg, Theme.Lilac, Theme.Line) : new Pill("Member", Theme.Sunken, Theme.Quiet, Theme.Line);
                all.Add(new CardBox(new Row(Head(user.Name), badge), Soft("Username: " + user.Username + "  ·  " + (user.Admin ? "Everything, including settings" : "Calendar and photos") + "  ·  " + seen),
                    new Row(LoginJob("Reset password and codes", Look.Plain, "reset" + user.Id, delegate
                    {
                        return Program.Sure("Make a reset link for " + user.Name + "?\r\n\r\nWhen it's used, they pick a new password and link their authenticator app again, and their other devices are signed out. Until then nothing changes.") ? Server.LoginJob("reset", user.Id, null, null) : null;
                    }), LoginJob("Remove", Look.Danger, "remove" + user.Id, delegate
                    {
                        return Program.Sure("Remove " + user.Name + "'s login?\r\n\r\nThey're signed out everywhere and can't sign in again. Calendar events and photos stay. This can't be undone.") ? Server.LoginJob("remove", user.Id, null, null) : null;
                    }))));
            }
            all.Add(new CardBox(Head("Add someone"), Say("You make a link, and they choose their own username and password."), new Row(LoginJob("Add someone", Look.Main, "add", delegate
            {
                var who = Program.AskNewLogin(this);
                return who == null ? null : Server.LoginJob("add", 0, who[0], who[1]);
            }))));
            return all.ToArray();
        }

        private Control[] Settings()
        {
            var start = new CheckBox { Text = "Show the icon by the clock when I sign in to Windows", Checked = Program.IconAtSignIn, AutoSize = true, ForeColor = Theme.Text, BackColor = Theme.Card, Font = Theme.Font(9.5f), Cursor = Cursors.Hand };
            start.CheckedChanged += delegate { Program.IconAtSignIn = start.Checked; };
            return new Control[]
            {
                Title("Settings"),
                new CardBox(Head("Starting up"), start, Soft("BooBooHome itself always starts with the computer, before anyone signs in.")),
                new CardBox(Head("Locked out?"), Say("If someone has lost their password or phone, press Reset beside their name in Logins."), new Row(new Push("Go to Logins", Look.Plain, delegate { Go("Logins"); }))),
                new CardBox(Head("Something not right?"), Say("Restarting takes a few seconds and doesn't lose anything."), new Row(ToolJob("Restart BooBooHome", Look.Plain, "restart"))),
            };
        }
    }
}
