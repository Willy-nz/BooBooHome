using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Text;
using System.Web.Script.Serialization;

namespace BooBooHome.Tray
{
    /// <summary>What the server on this computer says about itself (server/src/app.js, /api/window). Never leaves this computer.</summary>
    internal sealed class ServerInfo
    {
        public string Raw = "", Version = "", PublicAddress, LastBackup, TohyeeProblem, Latest, UpdateTrouble, UpdateState, UpdateMessage;
        public string[] Qr, ScreenAddresses = new string[0];
        public DateTime StartedAt, ScreenSeenAt, UpdateAt;
        public bool SetupNeeded, TohyeeLinked, UpdateReady;
        public int Screens;
        public PhotoInfo Photos = new PhotoInfo();
        public bool Updating { get { return UpdateState == "waiting" || UpdateState == "working"; } }
    }

    internal sealed class PhotoInfo
    {
        public bool Chosen, Low;
        public string Place, Before, Problem, CopyPlace, CopyProblem, Moving, Copying;
        public double Free, Total;
        public int Work, Personal, Frame;
        public DateTime CopiedAt;
    }

    /// <summary>The logins, and a link just made. Only an administrator gets these (tools.ps1, server/src/logins.js); /api/window never has them.</summary>
    internal sealed class LoginList
    {
        public string Error, LinkFor, Link;
        public int LinkHours;
        public string[] LinkQr;
        public Login[] Users;
    }

    internal sealed class Login
    {
        public int Id;
        public string Username, Name;
        public bool Admin;
        public DateTime SeenAt;
    }

    internal static class Server
    {
        public const string Address = "http://localhost:8099";

        public static bool Answers()
        {
            try { return Ask("GET", "/api/health").Length > 0; }
            catch (WebException) { return false; }
        }

        /// <summary>Null when the server isn't answering.</summary>
        public static ServerInfo Look()
        {
            try { return Read(Ask("GET", "/api/window")); }
            catch (WebException) { return null; }
            catch (IOException) { return null; }
        }

        /// <summary>Asks the server to do something. Null when it did, or what it said when it couldn't.</summary>
        public static string Do(string job)
        {
            try { Ask("POST", "/api/window/" + job); return null; }
            catch (WebException error)
            {
                if (error.Response != null)
                {
                    try
                    {
                        using (var reader = new StreamReader(error.Response.GetResponseStream(), Encoding.UTF8))
                            return Convert.ToString(((Dictionary<string, object>)new JavaScriptSerializer().DeserializeObject(reader.ReadToEnd()))["error"]);
                    }
                    catch (Exception) { return "Something went wrong. Try again."; }
                }
                return "BooBooHome isn't answering. Restart it, then try again.";
            }
        }

        private static string Ask(string method, string path)
        {
            var request = (HttpWebRequest)WebRequest.Create(Address + path);
            request.Method = method;
            request.Timeout = 20000;
            request.Proxy = null;
            request.Headers["X-BooBooHome-Window"] = "1";
            if (method == "POST")
            {
                request.ContentType = "application/json";
                request.Headers["Origin"] = Address;
                var body = Encoding.UTF8.GetBytes("{}");
                using (var stream = request.GetRequestStream()) stream.Write(body, 0, body.Length);
            }
            using (var response = request.GetResponse())
            using (var reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8)) return reader.ReadToEnd();
        }

        public static ServerInfo Read(string json)
        {
            var all = (Dictionary<string, object>)new JavaScriptSerializer().DeserializeObject(json);
            var update = (Dictionary<string, object>)all["update"];
            var progress = Get(update, "progress") as Dictionary<string, object>;
            return new ServerInfo
            {
                Raw = json, Version = Words(all, "version"), PublicAddress = Words(all, "publicAddress"), LastBackup = Words(all, "lastBackup"), TohyeeProblem = Words(all, "tohyeeProblem"),
                Qr = List(all, "qr"), ScreenAddresses = List(all, "screenAddresses") ?? new string[0], StartedAt = Time(all, "startedAt"), ScreenSeenAt = Time(all, "screenSeenAt"), Screens = Convert.ToInt32(all["screens"]),
                SetupNeeded = (bool)all["setupNeeded"], TohyeeLinked = (bool)all["tohyeeLinked"], Latest = Words(update, "latest"), UpdateReady = (bool)update["ready"], UpdateTrouble = Words(update, "trouble"),
                UpdateState = progress == null ? null : Words(progress, "state"), UpdateMessage = progress == null ? null : Words(progress, "message"), UpdateAt = progress == null ? DateTime.MinValue : Time(progress, "at"),
                Photos = ReadPhotos(Get(all, "photos") as Dictionary<string, object>),
            };
        }
        public static LoginList ReadLogins(string json)
        {
            var all = (Dictionary<string, object>)new JavaScriptSerializer().DeserializeObject(json);
            var list = new LoginList { Error = Words(all, "error") };
            list.Users = Array.ConvertAll((object[])all["users"], delegate(object item)
            {
                var u = (Dictionary<string, object>)item;
                return new Login { Id = Convert.ToInt32(u["id"]), Username = Words(u, "username"), Name = Words(u, "name"), Admin = Words(u, "role") == "admin", SeenAt = Time(u, "seenAt") };
            });
            var link = Get(all, "link") as Dictionary<string, object>;
            if (link != null) { list.LinkFor = Words(link, "for"); list.Link = Words(link, "link"); list.LinkHours = Convert.ToInt32(link["hours"]); list.LinkQr = List(link, "qr"); }
            return list;
        }
        public static string LoginJob(string what, int id, string name, string role)
        {
            return new JavaScriptSerializer().Serialize(new Dictionary<string, object> { { "do", what }, { "id", id }, { "name", name }, { "role", role } });
        }
        private static PhotoInfo ReadPhotos(Dictionary<string, object> all)
        {
            var p = new PhotoInfo();
            if (all == null) return p;
            var room = Get(all, "room") as Dictionary<string, object>;
            var counts = (Dictionary<string, object>)all["counts"];
            var copy = Get(all, "copy") as Dictionary<string, object>;
            p.Chosen = (bool)all["chosen"]; p.Low = (bool)all["low"]; p.Place = Words(all, "root"); p.Before = Words(all, "before"); p.Problem = Words(all, "problem"); p.Moving = Progress(all, "moving");
            p.Work = Convert.ToInt32(counts["work"]); p.Personal = Convert.ToInt32(counts["personal"]); p.Frame = Convert.ToInt32(counts["frame"]);
            if (room != null) { p.Free = Convert.ToDouble(room["free"]); p.Total = Convert.ToDouble(room["total"]); }
            if (copy != null) { p.CopyPlace = Words(copy, "root"); p.CopyProblem = Words(copy, "problem"); p.CopiedAt = Time(copy, "at"); p.Copying = Progress(copy, "running"); }
            return p;
        }
        private static string Progress(Dictionary<string, object> from, string name)
        {
            var at = Get(from, name) as Dictionary<string, object>;
            return at == null ? null : Convert.ToInt32(at["done"]).ToString("N0") + " of " + Convert.ToInt32(at["total"]).ToString("N0");
        }
        private static object Get(Dictionary<string, object> from, string name) { object value; return from.TryGetValue(name, out value) ? value : null; }
        private static string Words(Dictionary<string, object> from, string name) { return Get(from, name) as string; }
        private static string[] List(Dictionary<string, object> from, string name) { var list = Get(from, name) as object[]; return list == null ? null : Array.ConvertAll(list, Convert.ToString); }
        private static DateTime Time(Dictionary<string, object> from, string name)
        {
            var ms = Convert.ToDouble(Get(from, name) ?? 0);
            return ms <= 0 ? DateTime.MinValue : new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddMilliseconds(ms).ToLocalTime();
        }
    }
}
