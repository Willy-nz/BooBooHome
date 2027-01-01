using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Windows.Forms;

namespace BooBooHome.Tray
{
    /// <summary>For the build: pictures of each page with made-up details, to look at before a release.</summary>
    internal static class Pictures
    {
        public static int Take(string folder, Stream icon, Stream logo)
        {
            Directory.CreateDirectory(folder);
            var ms = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds;
            var qr = new string[29];
            for (var y = 0; y < 29; y++) for (var x = 0; x < 29; x++) qr[y] += (x * 7 + y * 5 + x * y) % 3 == 0 ? "1" : "0";
            Func<bool, string> sample = delegate(bool ready)
            {
                return "{\"version\":\"0.3.0\",\"startedAt\":" + (ms - 260000000L) + ",\"setupNeeded\":" + (ready ? "false" : "true") + ",\"publicAddress\":" + (ready ? "\"https://home-pc.tail1a2b3c.ts.net:8443\"" : "null")
                    + ",\"qr\":" + (ready ? "[\"" + string.Join("\",\"", qr) + "\"]" : "null") + ",\"screenAddresses\":[\"http://192.168.1.20:8098\"],\"screens\":" + (ready ? 1 : 0) + ",\"screenSeenAt\":" + (ready ? ms - 60000 : 0)
                    + ",\"lastBackup\":\"" + DateTime.Today.ToString("yyyy-MM-dd") + "\",\"tohyeeLinked\":" + (ready ? "true" : "false") + ",\"tohyeeProblem\":null,\"update\":{\"latest\":\"" + (ready ? "0.4.0" : "0.3.0") + "\",\"ready\":" + (ready ? "true" : "false") + ",\"trouble\":null,\"progress\":null},\"photos\":" + (ready ? "{\"chosen\":true,\"root\":\"D:\\\\BooBooHome Photos\",\"before\":null,\"problem\":null,\"room\":{\"free\":1520000000000,\"total\":2000000000000},\"low\":false,\"counts\":{\"work\":1204,\"personal\":18230,\"frame\":46},\"moving\":null,\"copy\":{\"root\":\"E:\\\\BooBooHome Photos copy\",\"at\":" + (ms - 36000000L) + ",\"problem\":null,\"running\":null}}" : "{\"chosen\":false,\"root\":null,\"before\":null,\"problem\":null,\"room\":null,\"low\":false,\"counts\":{\"work\":0,\"personal\":0,\"frame\":0},\"moving\":null,\"copy\":null}") + "}";
            };
            using (var window = new MainWindow(new Icon(icon), Image.FromStream(logo)))
            {
                window.ReallyClose = true;
                window.Show();
                Action<string, string> shoot = delegate(string page, string name)
                {
                    window.Go(page);
                    for (var i = 0; i < 5; i++) { Application.DoEvents(); System.Threading.Thread.Sleep(40); }
                    using (var whole = new Bitmap(window.Width, window.Height))
                    {
                        // Mono (used to try this out away from Windows) only draws the empty form with DrawToBitmap.
                        if (Environment.OSVersion.Platform == PlatformID.Unix) using (var g = Graphics.FromImage(whole)) g.CopyFromScreen(window.Location, Point.Empty, window.Size);
                        else window.DrawToBitmap(whole, new Rectangle(0, 0, window.Width, window.Height));
                        whole.Save(Path.Combine(folder, name + ".png"), ImageFormat.Png);
                    }
                };
                window.Show(Server.Read(sample(false)));
                shoot("Home", "1-new");
                shoot("Photos", "1-photos");
                window.Show(Server.Read(sample(true)));
                foreach (var page in new[] { "Home", "Phones", "Kitchen screen", "Photos", "Updates", "Backups", "Settings" }) shoot(page, "2-" + page.Replace(' ', '-').ToLowerInvariant());
                window.Go("Logins");
                shoot("Logins", "2-logins-closed");
                const string people = "\"users\":[{\"id\":1,\"username\":\"alex\",\"name\":\"Alex\",\"role\":\"admin\",\"seenAt\":1798700000000},{\"id\":2,\"username\":\"robin\",\"name\":\"Robin\",\"role\":\"member\",\"seenAt\":0}]";
                window.ShowLogins("{\"error\":null," + people + ",\"link\":null}");
                shoot("Logins", "2-logins");
                window.ShowLogins("{\"error\":null," + people + ",\"link\":{\"for\":\"Robin\",\"hours\":24,\"link\":\"https://home-pc.tail1a2b3c.ts.net:8443/#join=made-up\",\"qr\":[\"" + string.Join("\",\"", qr) + "\"]}}");
                shoot("Logins", "2-logins-link");
                window.Show(null);
                shoot("Home", "3-not-answering");
            }
            return 0;
        }
    }
}
