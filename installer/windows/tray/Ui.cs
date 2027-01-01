using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace BooBooHome.Tray
{
    /// <summary>The look: Tohyee's server window (dark, a sidebar, cards), in BooBooHome's lilac.</summary>
    internal static class Theme
    {
        public static readonly Color Page = Color.FromArgb(0x1C, 0x1D, 0x23), Side = Color.FromArgb(0x14, 0x15, 0x1A), Card = Color.FromArgb(0x26, 0x28, 0x30), Line = Color.FromArgb(0x38, 0x3A, 0x45);
        public static readonly Color Text = Color.FromArgb(0xF3, 0xF3, 0xF6), Quiet = Color.FromArgb(0xB4, 0xB6, 0xC2), Lilac = Color.FromArgb(0xB7, 0xAB, 0xF5), Button = Color.FromArgb(0x6C, 0x5B, 0xB8), Button2 = Color.FromArgb(0x38, 0x3B, 0x48);
        public static readonly Color Danger = Color.FromArgb(0x7A, 0x2B, 0x3B), Good = Color.FromArgb(0x4A, 0xD0, 0x7F), Warn = Color.FromArgb(0xF5, 0xBB, 0x3A), WarnCard = Color.FromArgb(0x33, 0x2C, 0x1B), WarnLine = Color.FromArgb(0x74, 0x5B, 0x1E), Chosen = Color.FromArgb(0x2C, 0x2A, 0x3C);
        private static readonly Dictionary<string, Font> fonts = new Dictionary<string, Font>();
        private static readonly float scale = FindScale();

        private static float FindScale()
        {
            using (var g = Graphics.FromHwnd(IntPtr.Zero)) return g.DpiX / 96f;
        }
        public static int S(int pixels) { return (int)Math.Round(pixels * scale); }
        public static Font Font(float size, bool bold = false, string family = null)
        {
            var key = size + "|" + bold + "|" + family;
            Font font;
            if (!fonts.TryGetValue(key, out font)) fonts[key] = font = new Font(family ?? (bold ? "Segoe UI Semibold" : "Segoe UI"), size);
            return font;
        }
        public static GraphicsPath Round(Rectangle r, int radius)
        {
            var d = radius * 2;
            var path = new GraphicsPath();
            path.AddArc(r.X, r.Y, d, d, 180, 90);
            path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }
        public static void FillRound(Graphics g, Rectangle r, int radius, Color fill, Color? line)
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using (var path = Round(new Rectangle(r.X, r.Y, r.Width - 1, r.Height - 1), radius))
            {
                using (var brush = new SolidBrush(fill)) g.FillPath(brush, path);
                if (line.HasValue) using (var pen = new Pen(line.Value)) g.DrawPath(pen, path);
            }
        }

        [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);
        [DllImport("uxtheme.dll", CharSet = CharSet.Unicode)] private static extern int SetWindowTheme(IntPtr window, string app, string id);
        /// <summary>Dark title bar and scroll bars where Windows has them; the usual ones where it doesn't.</summary>
        public static void Darken(Form form, Control scroller)
        {
            try
            {
                var on = 1;
                DwmSetWindowAttribute(form.Handle, 20, ref on, 4);
                SetWindowTheme(scroller.Handle, "DarkMode_Explorer", null);
            }
            catch (DllNotFoundException) { }
            catch (EntryPointNotFoundException) { }
        }
    }

    /// <summary>Something that works out its own height for a width.</summary>
    internal interface IArrange { int Arrange(int width); }

    internal sealed class Words : Control, IArrange
    {
        private const TextFormatFlags Flags = TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding | TextFormatFlags.TextBoxControl;
        public Words(string text, float size, Color colour, bool bold = false)
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.SupportsTransparentBackColor | ControlStyles.ResizeRedraw, true);
            SetStyle(ControlStyles.Selectable, false);
            BackColor = Color.Transparent;
            Font = Theme.Font(size, bold);
            ForeColor = colour;
            Text = text;
            AccessibleRole = AccessibleRole.StaticText;
            AccessibleName = text;
        }
        public Size Natural() { return TextRenderer.MeasureText(Text, Font, new Size(int.MaxValue, int.MaxValue), TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding); }
        public int Arrange(int width) { return TextRenderer.MeasureText(Text.Length == 0 ? " " : Text, Font, new Size(width, int.MaxValue), Flags).Height + 1; }
        protected override void OnPaint(PaintEventArgs e) { TextRenderer.DrawText(e.Graphics, Text, Font, ClientRectangle, ForeColor, Flags); }
    }

    internal enum Look { Main, Plain, Danger }

    internal sealed class Push : Button
    {
        private readonly Look look;
        private bool hover;
        public Push(string text, Look look, Action click)
        {
            this.look = look;
            Text = text;
            Font = Theme.Font(9.5f, look == Look.Main);
            Height = Theme.S(36);
            Width = TextRenderer.MeasureText(text, Font).Width + Theme.S(30);
            Cursor = Cursors.Hand;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true);
            MouseEnter += delegate { hover = true; Invalidate(); };
            MouseLeave += delegate { hover = false; Invalidate(); };
            Click += delegate { click(); };
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.Clear(Parent == null ? Theme.Card : Parent.BackColor);
            var fill = look == Look.Main ? Theme.Button : look == Look.Danger ? Theme.Danger : Theme.Button2;
            if (!Enabled) fill = ControlPaint.Dark(fill, 0.05f);
            else if (hover) fill = ControlPaint.Light(fill, 0.25f);
            Theme.FillRound(e.Graphics, ClientRectangle, Theme.S(6), fill, Focused && ShowFocusCues ? Theme.Lilac : (Color?)null);
            TextRenderer.DrawText(e.Graphics, Text, Font, ClientRectangle, Enabled ? Color.White : Theme.Quiet, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
        }
    }

    /// <summary>Things under each other, each as wide as it.</summary>
    internal class Stack : Panel, IArrange
    {
        protected int Pad, Gap;
        public Stack(int pad, int gap, params Control[] items)
        {
            Pad = Theme.S(pad);
            Gap = Theme.S(gap);
            DoubleBuffered = true;
            SetStyle(ControlStyles.ResizeRedraw, true);
            foreach (var item in items) if (item != null) Controls.Add(item);
        }
        public int Arrange(int width)
        {
            var y = Pad;
            foreach (Control item in Controls)
            {
                var fluid = item as IArrange;
                if (fluid != null) item.SetBounds(Pad, y, width - 2 * Pad, fluid.Arrange(width - 2 * Pad));
                else item.Location = new Point(Pad, y);
                y += item.Height + Gap;
            }
            return Math.Max(0, y - (Controls.Count > 0 ? Gap : 0)) + Pad;
        }
    }

    internal sealed class CardBox : Stack
    {
        private readonly Color line;
        public CardBox(params Control[] items) : this(Theme.Card, Theme.Line, items) { }
        public CardBox(Color fill, Color line, params Control[] items) : base(22, 8, items) { BackColor = fill; this.line = line; }
        protected override void OnPaintBackground(PaintEventArgs e)
        {
            e.Graphics.Clear(Theme.Page);
            Theme.FillRound(e.Graphics, ClientRectangle, Theme.S(12), BackColor, line);
        }
    }

    /// <summary>Things beside each other, going on to the next line when they don't fit.</summary>
    internal sealed class Row : Panel, IArrange
    {
        private readonly int space = Theme.S(9);
        public Row(params Control[] items)
        {
            foreach (var item in items) if (item != null) Controls.Add(item);
        }
        public int Arrange(int width)
        {
            int x = 0, y = 0, tall = 0;
            foreach (Control item in Controls)
            {
                var words = item as Words;
                if (words != null) item.Size = words.Natural();
                if (x > 0 && x + item.Width > width) { x = 0; y += tall + space; tall = 0; }
                item.Location = new Point(x, y);
                x += item.Width + space;
                tall = Math.Max(tall, item.Height);
            }
            foreach (Control item in Controls) if (item.Top == y) item.Top = y + (tall - item.Height) / 2;
            return y + tall;
        }
    }

    /// <summary>Words on the left and a button on the right.</summary>
    internal sealed class Beside : Panel, IArrange
    {
        private readonly Control left, right;
        public Beside(Control left, Control right)
        {
            this.left = left;
            this.right = right;
            Controls.Add(left);
            Controls.Add(right);
        }
        public int Arrange(int width)
        {
            var room = width - right.Width - Theme.S(18);
            var height = Math.Max(((IArrange)left).Arrange(room), right.Height);
            left.SetBounds(0, 0, room, ((IArrange)left).Arrange(room));
            right.Location = new Point(width - right.Width, right is Qr ? 0 : (height - right.Height) / 2);
            return height;
        }
    }

    /// <summary>Cards two to a row, or one in a narrow window.</summary>
    internal sealed class Tiles : Panel, IArrange
    {
        public Tiles(params Control[] items) { Controls.AddRange(items); }
        public int Arrange(int width)
        {
            var gap = Theme.S(16);
            var across = width >= Theme.S(500) ? 2 : 1;
            var each = (width - gap * (across - 1)) / across;
            var y = 0;
            for (var i = 0; i < Controls.Count; i += across)
            {
                var tall = 0;
                for (var j = i; j < Math.Min(i + across, Controls.Count); j++) tall = Math.Max(tall, ((IArrange)Controls[j]).Arrange(each));
                for (var j = i; j < Math.Min(i + across, Controls.Count); j++) Controls[j].SetBounds((j - i) * (each + gap), y, each, tall);
                y += tall + gap;
            }
            return Math.Max(0, y - gap);
        }
    }

    /// <summary>A coloured dot, for on and off.</summary>
    internal sealed class Dot : Control
    {
        public Dot(Color colour)
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.SupportsTransparentBackColor | ControlStyles.OptimizedDoubleBuffer, true);
            SetStyle(ControlStyles.Selectable, false);
            BackColor = Color.Transparent;
            ForeColor = colour;
            Size = new Size(Theme.S(12), Theme.S(12));
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using (var brush = new SolidBrush(ForeColor)) e.Graphics.FillEllipse(brush, Theme.S(1), Theme.S(1), Theme.S(9), Theme.S(9));
        }
    }

    internal sealed class Qr : Control
    {
        private readonly string[] rows;
        public Qr(string[] rows, string says = "QR code for the phone address")
        {
            this.rows = rows;
            DoubleBuffered = true;
            AccessibleName = says;
            Size = new Size(Theme.S(168), Theme.S(168));
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.Clear(Parent.Parent == null ? Theme.Card : Parent.Parent.BackColor);
            Theme.FillRound(e.Graphics, ClientRectangle, Theme.S(8), Color.White, null);
            e.Graphics.SmoothingMode = SmoothingMode.None;
            var cell = Math.Max(1, Width / (rows.Length + 8));
            var start = (Width - cell * rows.Length) / 2;
            for (var y = 0; y < rows.Length; y++)
                for (var x = 0; x < rows[y].Length; x++)
                    if (rows[y][x] == '1') e.Graphics.FillRectangle(Brushes.Black, start + x * cell, start + y * cell, cell, cell);
        }
    }

    /// <summary>A page's name in the sidebar.</summary>
    internal sealed class NavItem : Button
    {
        private readonly string glyph;
        private bool chosen, badge, hover;
        public NavItem(string text, string glyph, Action click)
        {
            this.glyph = glyph;
            Text = text;
            Height = Theme.S(36);
            Cursor = Cursors.Hand;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true);
            MouseEnter += delegate { hover = true; Invalidate(); };
            MouseLeave += delegate { hover = false; Invalidate(); };
            Click += delegate { click(); };
        }
        public bool Chosen { set { if (chosen != value) { chosen = value; Invalidate(); } } }
        public bool Badge { set { if (badge != value) { badge = value; AccessibleName = Text + (value ? ", needs a look" : ""); Invalidate(); } } }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.Clear(Theme.Side);
            if (chosen || hover || (Focused && ShowFocusCues)) Theme.FillRound(g, ClientRectangle, Theme.S(6), Theme.Chosen, Focused && ShowFocusCues ? Theme.Lilac : (Color?)null);
            if (chosen) using (var brush = new SolidBrush(Theme.Lilac)) g.FillRectangle(brush, 0, Theme.S(10), Theme.S(3), Height - Theme.S(20));
            var middle = TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix;
            TextRenderer.DrawText(g, glyph, Theme.Font(12f, false, "Segoe MDL2 Assets"), new Rectangle(Theme.S(12), 0, Theme.S(30), Height), chosen ? Theme.Lilac : Theme.Quiet, middle);
            TextRenderer.DrawText(g, Text, Theme.Font(10f, chosen), new Rectangle(Theme.S(46), 0, Width - Theme.S(60), Height), chosen ? Color.White : Theme.Quiet, middle);
            if (badge)
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                using (var brush = new SolidBrush(Theme.Warn)) g.FillEllipse(brush, Width - Theme.S(26), Height / 2 - Theme.S(5), Theme.S(10), Theme.S(10));
            }
        }
    }
}
