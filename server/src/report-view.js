"use strict";
/*
 * Turns a Tohyee Analytics report's answers into plain things to draw: numbers, bars, columns and small tables, with every
 * figure already in words. Pages never see Tohyee's own answer. Anything that's money is marked, so it can be left out.
 */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const BEFORE = { this_month: "the month before", last_month: "the month before", this_quarter: "the quarter before", this_financial_year: "the year before", last_financial_year: "the year before", last_12_months: "the 12 months before" };
const MAX_BARS = 8;
const MAX_POINTS = 14;
const MAX_ROWS = 10;
const words = (value, max) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Whether these figures are money: by what the column holds, or by how the report shows it. */
const isMoney = (column, number) => column.format === "money" || (number || {}).style === "currency" || /[$€£¥]|nzd|dollar/i.test(`${(number || {}).prefix || ""}${(number || {}).suffix || ""}`);

function sayNumber(raw, column, number) {
  if (raw === null || raw === undefined || raw === "") return "–";
  if (column.format === "date") return sayDate(String(raw), "day");
  let n = Number(raw);
  if (!Number.isFinite(n) || column.format === "text" || column.format === "boolean") return words(String(raw), 80);
  const f = number || {};
  const style = f.style && f.style !== "auto" ? f.style : column.format === "money" ? "currency" : column.format === "percent" ? "percent" : "plain";
  if (style === "percent") n *= 100;
  let end = "";
  if (f.compact && Math.abs(n) >= 1000) {
    const [by, letter] = Math.abs(n) >= 1e6 ? [1e6, "M"] : [1000, "K"];
    n /= by;
    end = letter;
  }
  const places = Number.isInteger(f.decimals) ? f.decimals : end || style === "percent" ? 1 : style === "currency" ? 2 : column.format === "integer" ? 0 : 2;
  const least = Number.isInteger(f.decimals) || style === "currency" ? places : 0;
  const said = Math.abs(n).toLocaleString("en-NZ", { minimumFractionDigits: Math.min(least, 4), maximumFractionDigits: Math.min(places, 4), useGrouping: f.thousands !== false });
  const minus = n < 0 && /[1-9]/.test(said) ? "-" : "";
  return `${minus}${words(f.prefix, 20)}${style === "currency" ? "$" : ""}${said}${end}${style === "percent" ? "%" : ""}${f.suffix ? ` ${words(f.suffix, 20)}` : ""}`;
}
function sayDate(raw, grain) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (!m) return words(raw, 40) || "(blank)";
  const month = MONTHS[+m[2] - 1];
  if (grain === "year") return m[1];
  if (grain === "month") return month;
  if (grain === "quarter" || grain === "fquarter" || grain === "fyear") return `${month} ${m[1]}`;
  return `${+m[3]} ${month}`;
}
function sayCategory(raw, column) {
  if (raw === null || raw === undefined || raw === "") return "(blank)";
  if (column.valueLabels && column.valueLabels[raw]) return words(column.valueLabels[raw], 80);
  return column.format === "date" ? sayDate(String(raw), column.grain) : column.format === "text" ? words(String(raw), 80) : sayNumber(raw, column, column.number);
}

/** One tile and Tohyee's answer to it, or null when it's a kind only Tohyee can show. */
function viewTile(tile, answer, preset) {
  const base = { id: String(tile.id), title: words(tile.title, 100), about: words(((tile.format || {}).card || {}).subtitle, 200) };
  if (!answer || answer.pivot || !Array.isArray(answer.columns) || !Array.isArray(answer.rows)) return null;
  const series = Array.isArray((tile.format || {}).series) ? tile.format.series : [];
  const groups = answer.columns.filter((c) => c.role === "category");
  const values = answer.columns.filter((c) => c.role === "measure").map((c) => {
    const m = /^m(\d+)(?:_(\w+))?$/.exec(c.key) || [];
    const number = (series[+m[1]] || {}).number || c.number || null;
    return { ...c, number, money: isMoney(c, number), compare: m[2] || null, of: `m${m[1]}` };
  });
  const own = values.filter((v) => !v.compare);
  if (!own.length) return null;
  const money = groups.some((g) => isMoney(g, g.number));
  const say = (row, v) => sayNumber(row[v.key], v, v.number);

  if (!groups.length) {
    const row = answer.rows[0] || {};
    const before = (v) => {
      const then = values.find((x) => x.of === v.key && x.compare);
      if (!then || row[then.key] === null || row[then.key] === undefined) return null;
      return `${say(row, then)} ${then.compare === "py" ? "a year before" : BEFORE[(tile.dates || {}).preset || preset] || "the time before"}`;
    };
    return { ...base, kind: "numbers", items: own.map((v) => ({ label: words(v.label, 80), value: say(row, v), before: before(v), money: v.money })) };
  }
  const drawn = (kind, rows) => {
    const [group] = groups;
    return {
      ...base, kind, money, more: answer.rows.length - rows.length,
      series: own.slice(0, 3).map((v) => {
        const top = Math.max(0, ...rows.map((r) => Number(r[v.key]) || 0));
        return { label: words(v.label, 80), money: v.money, points: rows.map((r) => ({ name: sayCategory(r[group.key], group), value: say(r, v), share: top ? Math.max(0, Math.round(((Number(r[v.key]) || 0) / top) * 1000) / 1000) : 0 })) };
      }),
    };
  };
  if (groups.length === 1 && tile.visual !== "table") {
    // Dates run along the bottom, newest last, and only the newest fit; anything else is a list of bars, in the report's order.
    if (groups[0].format === "date") return drawn("columns", answer.rows.slice(-MAX_POINTS));
    if (["bar", "column", "pie", "donut", "funnel", "treemap", "combo", "line", "area"].includes(tile.visual)) return drawn("bars", answer.rows.slice(0, MAX_BARS));
    return null;
  }
  if (!["table", "column", "bar", "line", "area", "combo"].includes(tile.visual)) return null;
  const columns = [...groups.map((g) => ({ g, head: words(g.label, 40).replace(/_/g, " "), money: isMoney(g, g.number) })), ...own.map((v) => ({ v, head: words(v.label, 40), money: v.money }))].slice(0, 5);
  const rows = answer.rows.slice(0, MAX_ROWS);
  return { ...base, kind: "table", heads: columns.map((c) => ({ words: c.head, money: c.money, figure: Boolean(c.v) })), rows: rows.map((r) => columns.map((c) => (c.v ? say(r, c.v) : sayCategory(r[c.g.key], c.g)))), more: answer.rows.length - rows.length };
}

/** The same tile with every amount of money taken out, or null when that's all it had. */
function withoutMoney(tile) {
  const about = /[$€£¥]\s*\d/.test(tile.about) ? "" : tile.about;
  if (/[$€£¥]\s*\d/.test(tile.title) || tile.money) return null;
  if (tile.kind === "numbers") {
    const items = tile.items.filter((x) => !x.money);
    return items.length ? { ...tile, about, items } : null;
  }
  if (tile.series) {
    const series = tile.series.filter((x) => !x.money);
    return series.length ? { ...tile, about, series } : null;
  }
  if (tile.kind === "table") {
    const keep = tile.heads.map((x, i) => (x.money ? -1 : i)).filter((i) => i >= 0);
    if (!keep.some((i) => tile.heads[i].figure)) return null;
    return { ...tile, about, heads: keep.map((i) => tile.heads[i]), rows: tile.rows.map((r) => keep.map((i) => r[i])) };
  }
  return { ...tile, about };
}

module.exports = { viewTile, withoutMoney, sayNumber };
