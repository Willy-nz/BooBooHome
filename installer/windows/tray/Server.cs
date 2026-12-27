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
        public bool Updating { get { return UpdateState == "waiting" || UpdateState == "working"; } }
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
            };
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
