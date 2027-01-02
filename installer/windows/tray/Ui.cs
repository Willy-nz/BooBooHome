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
        public static readonly Color Page = Color.FromArgb(0x19, 0x1A, 0x20), Side = Color.FromArgb(0x12, 0x13, 0x18), Card = Color.FromArgb(0x23, 0x25, 0x2E), CardHover = Color.FromArgb(0x29, 0x2C, 0x36), Sunken = Color.FromArgb(0x18, 0x1A, 0x21), Line = Color.FromArgb(0x35, 0x38, 0x45), CardTop = Color.FromArgb(0x3A, 0x3D, 0x4B);
        public static readonly Color Text = Color.FromArgb(0xF3, 0xF3, 0xF6), Quiet = Color.FromArgb(0xAE, 0xB2, 0xC0), Lilac = Color.FromArgb(0xBC, 0xB0, 0xF7), Button = Color.FromArgb(0x6B, 0x59, 0xB8), Button2 = Color.FromArgb(0x32, 0x35, 0x42), ButtonBorder = Color.FromArgb(0x46, 0x4A, 0x5B);
        public static readonly Color Danger = Color.FromArgb(0x82, 0x2F, 0x40), Good = Color.FromArgb(0x4A, 0xD0, 0x7F), Warn = Color.FromArgb(0xF5, 0xBB, 0x3A), WarnCard = Color.FromArgb(0x2D, 0x27, 0x1A), WarnLine = Color.FromArgb(0x6E, 0x56, 0x20), Chosen = Color.FromArgb(0x2A, 0x28, 0x3B), NavHover = Color.FromArgb(0x1D, 0x1F, 0x28), BadgeBg = Color.FromArgb(0x2E, 0x2B, 0x44);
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
            var d = Math.Min(radius * 2, Math.Min(r.Width, r.Height));
            var path = new GraphicsPath();
            if (d <= 0) { path.AddRectangle(r); return path; }
            path.AddArc(r.X, r.Y, d, d, 180, 90);
            path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }
        public static void FillRound(Graphics g, Rectangle r, int radius, Color fill, Color? line)
        {
            if (r.Width <= 1 || r.Height <= 1) return;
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

    /// <summary>A small rounded label pill, such as a role or status tag.</summary>
    internal sealed class Pill : Control
    {
        private readonly Color fill, line;
        public Pill(string text, Color fill, Color fore, Color? line = null)
        {
            this.fill = fill;
            this.line = line ?? Color.Transparent;
            Text = text;
            Font = Theme.Font(8.2f, true);
            ForeColor = fore;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.SupportsTransparentBackColor, true);
            SetStyle(ControlStyles.Selectable, false);
            BackColor = Color.Transparent;
            var sz = TextRenderer.MeasureText(text, Font, new Size(int.MaxValue, int.MaxValue), TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding);
            Size = new Size(sz.Width + Theme.S(18), Theme.S(22));
            AccessibleRole = AccessibleRole.StaticText;
            AccessibleName = text;
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            Theme.FillRound(e.Graphics, ClientRectangle, Height / 2, fill, line == Color.Transparent ? (Color?)null : line);
            TextRenderer.DrawText(e.Graphics, Text, Font, ClientRectangle, ForeColor, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
        }
    }

    /// <summary>A sunken rounded box for an address or folder path.</summary>
    internal sealed class CodeChip : Control, IArrange
    {
        private const TextFormatFlags Flags = TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding | TextFormatFlags.TextBoxControl;
        public CodeChip(string text, float size = 10.8f)
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.SupportsTransparentBackColor | ControlStyles.ResizeRedraw, true);
            SetStyle(ControlStyles.Selectable, false);
            BackColor = Color.Transparent;
            Font = Theme.Font(size, true);
            ForeColor = Theme.Lilac;
            Text = text;
            AccessibleRole = AccessibleRole.StaticText;
            AccessibleName = text;
        }
        public int Arrange(int width)
        {
            var padX = Theme.S(12);
            var padY = Theme.S(8);
            var inner = Math.Max(Theme.S(40), width - 2 * padX);
            var h = TextRenderer.MeasureText(Text.Length == 0 ? " " : Text, Font, new Size(inner, int.MaxValue), Flags).Height;
            return h + 2 * padY + 1;
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            Theme.FillRound(e.Graphics, ClientRectangle, Theme.S(8), Theme.Sunken, Theme.Line);
            var padX = Theme.S(12);
            var padY = Theme.S(8);
            var rect = new Rectangle(padX, padY, Math.Max(1, Width - 2 * padX), Math.Max(1, Height - 2 * padY));
            TextRenderer.DrawText(e.Graphics, Text, Font, rect, ForeColor, Flags);
        }
    }

    /// <summary>A slim rounded progress bar, used for drive space.</summary>
    internal sealed class Meter : Control, IArrange
    {
        private readonly double share;
        private readonly Color fill;
        public Meter(double share, Color fill)
        {
            this.share = Math.Max(0.0, Math.Min(1.0, share));
            this.fill = fill;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.SupportsTransparentBackColor | ControlStyles.ResizeRedraw, true);
            SetStyle(ControlStyles.Selectable, false);
            BackColor = Color.Transparent;
        }
        public int Arrange(int width) { return Theme.S(8); }
        protected override void OnPaint(PaintEventArgs e)
        {
            var r = Height / 2;
            Theme.FillRound(e.Graphics, ClientRectangle, r, Theme.Sunken, Theme.Line);
            var w = (int)Math.Round(Width * share);
            if (w > 2) Theme.FillRound(e.Graphics, new Rectangle(0, 0, Math.Max(Height, w), Height), r, fill, null);
        }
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
            Font = Theme.Font(9.4f, look == Look.Main);
            Height = Theme.S(36);
            Width = TextRenderer.MeasureText(text, Font).Width + Theme.S(34);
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
            if (!Enabled) fill = ControlPaint.Dark(fill, 0.08f);
            else if (hover) fill = ControlPaint.Light(fill, 0.14f);
            Color? border = Focused && ShowFocusCues ? Theme.Lilac : look == Look.Plain ? Theme.ButtonBorder : (Color?)null;
            Theme.FillRound(e.Graphics, ClientRectangle, Theme.S(8), fill, border);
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
            var first = true;
            foreach (Control item in Controls)
            {
                if (!first && item is Row && HasPush(item)) y += Theme.S(4);
                var fluid = item as IArrange;
                if (fluid != null) item.SetBounds(Pad, y, width - 2 * Pad, fluid.Arrange(width - 2 * Pad));
                else item.Location = new Point(Pad, y);
                y += item.Height + Gap;
                first = false;
            }
            return Math.Max(0, y - (Controls.Count > 0 ? Gap : 0)) + Pad;
        }
        private static bool HasPush(Control c)
        {
            foreach (Control child in c.Controls) if (child is Push) return true;
            return false;
        }
    }

    internal sealed class CardBox : Stack
    {
        private readonly Color baseFill, line;
        private readonly Color? accent;
        private readonly Action click;
        private bool hover;
        public CardBox(params Control[] items) : this(Theme.Card, Theme.Line, null, null, items) { }
        public CardBox(Color fill, Color line, params Control[] items) : this(fill, line, null, null, items) { }
        public CardBox(Color fill, Color line, Color? accent, Action click, params Control[] items) : base(22, 9, items)
        {
            baseFill = fill;
            BackColor = fill;
            this.line = line;
            this.accent = accent;
            this.click = click;
            if (click != null)
            {
                Cursor = Cursors.Hand;
                WireClick(this);
            }
        }
        private void WireClick(Control c)
        {
            c.Cursor = Cursors.Hand;
            c.Click += delegate { click(); };
            c.MouseEnter += delegate { SetHover(true); };
            c.MouseLeave += delegate { if (!ClientRectangle.Contains(PointToClient(MousePosition))) SetHover(false); };
            foreach (Control child in c.Controls) WireClick(child);
        }
        private void SetHover(bool on)
        {
            if (hover == on) return;
            hover = on;
            var bg = on ? Theme.CardHover : baseFill;
            BackColor = bg;
            foreach (Control child in Controls) if (child is Panel) child.BackColor = bg;
            Invalidate();
        }
        protected override void OnPaintBackground(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.Clear(Theme.Page);
            var bg = hover ? Theme.CardHover : baseFill;
            var border = hover ? Theme.ButtonBorder : line;
            var radius = Theme.S(12);
            Theme.FillRound(g, ClientRectangle, radius, bg, border);
            if (accent.HasValue)
            {
                using (var clip = Theme.Round(new Rectangle(0, 0, Width - 1, Height - 1), radius))
                {
                    var state = g.Save();
                    g.SetClip(clip);
                    using (var brush = new SolidBrush(accent.Value)) g.FillRectangle(brush, 0, 0, Theme.S(4), Height);
                    g.Restore(state);
                }
            }
            else if (bg == Theme.Card || bg == Theme.CardHover)
            {
                using (var pen = new Pen(Theme.CardTop)) g.DrawLine(pen, radius, 1, Width - radius - 1, 1);
            }
            if (click != null)
            {
                TextRenderer.DrawText(g, "›", Theme.Font(14f), new Rectangle(Width - Theme.S(30), Theme.S(14), Theme.S(18), Theme.S(24)), hover ? Theme.Lilac : Theme.Quiet, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
            }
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

    /// <summary>A coloured dot with a soft halo, for on and off.</summary>
    internal sealed class Dot : Control
    {
        public Dot(Color colour)
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.SupportsTransparentBackColor | ControlStyles.OptimizedDoubleBuffer, true);
            SetStyle(ControlStyles.Selectable, false);
            BackColor = Color.Transparent;
            ForeColor = colour;
            Size = new Size(Theme.S(14), Theme.S(14));
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using (var halo = new SolidBrush(Color.FromArgb(48, ForeColor))) e.Graphics.FillEllipse(halo, Theme.S(0), Theme.S(0), Theme.S(13), Theme.S(13));
            using (var brush = new SolidBrush(ForeColor)) e.Graphics.FillEllipse(brush, Theme.S(2), Theme.S(2), Theme.S(9), Theme.S(9));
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
            Theme.FillRound(e.Graphics, ClientRectangle, Theme.S(10), Color.White, null);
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
            if (chosen || hover || (Focused && ShowFocusCues))
            {
                var bg = chosen ? Theme.Chosen : Theme.NavHover;
                Theme.FillRound(g, ClientRectangle, Theme.S(8), bg, Focused && ShowFocusCues ? Theme.Lilac : (Color?)null);
            }
            if (chosen)
            {
                var bar = new Rectangle(Theme.S(4), Theme.S(9), Theme.S(3), Height - Theme.S(18));
                Theme.FillRound(g, bar, Theme.S(2), Theme.Lilac, null);
            }
            var middle = TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix;
            TextRenderer.DrawText(g, glyph, Theme.Font(11.5f, false, "Segoe MDL2 Assets"), new Rectangle(Theme.S(14), 0, Theme.S(28), Height), chosen ? Theme.Lilac : Theme.Quiet, middle);
            TextRenderer.DrawText(g, Text, Theme.Font(9.8f, chosen), new Rectangle(Theme.S(46), 0, Width - Theme.S(60), Height), chosen ? Color.White : hover ? Theme.Text : Theme.Quiet, middle);
            if (badge)
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                using (var halo = new SolidBrush(Color.FromArgb(56, Theme.Warn))) g.FillEllipse(halo, Width - Theme.S(26), Height / 2 - Theme.S(6), Theme.S(12), Theme.S(12));
                using (var brush = new SolidBrush(Theme.Warn)) g.FillEllipse(brush, Width - Theme.S(24), Height / 2 - Theme.S(4), Theme.S(8), Theme.S(8));
            }
        }
    }
}
