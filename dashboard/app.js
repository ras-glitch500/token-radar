// The token radar's page. It reads window.RADAR (written beside dashboard/ by main.ts) and renders the
// ranked board, the filters and the per-protocol drawer: the model's own arithmetic, the risk score,
// the farm plan and the token-bearing peers the multiple came from. No framework, no network, no build
// step; every byte it shows is in data.js.
//
// A view is a link: #q=…&cat=…&chain=…&risk=…&wl=1&sort=…&p=slug.
(function(){
  "use strict";
  var D = window.RADAR;
  if (!D) return;
  var rows = D.rows, peers = D.token_peers || [];
  var $ = function(id){ return document.getElementById(id); };

  function usd(n){
    if (n == null) return "—";
    if (n >= 1e9) return "$" + (n/1e9).toFixed(n >= 1e10 ? 1 : 2) + "B";
    if (n >= 1e6) return "$" + (n/1e6).toFixed(n >= 1e8 ? 0 : 1) + "M";
    if (n >= 1e3) return "$" + (n/1e3).toFixed(0) + "K";
    return "$" + Math.round(n);
  }
  function pct(v){
    if (v == null) return "—";
    var s = (v > 0 ? "+" : "") + v.toFixed(1) + "%";
    return s;
  }
  function pctClass(v){ return v == null ? "flat" : v > 0.05 ? "up" : v < -0.05 ? "down" : "flat"; }
  function riskClass(s){ return s < 25 ? "" : s < 50 ? " m" : " h"; }
  function age(d){
    if (d == null) return "unknown";
    if (d < 60) return d + " days";
    if (d < 730) return Math.round(d/30) + " months";
    return (d/365).toFixed(1) + " years";
  }
  function plural(n, one, many){ return n + " " + (n === 1 ? one : many); }
  function esc(s){ return String(s).replace(/[&<>"]/g, function(c){ return ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[c]; }); }

  /* provenance */
  var c = D.counts;
  $("prov").innerHTML = "Snapshot <b>" + esc(D.as_of) + "</b><br>" + c.protocols + " protocols · <b>" + c.rows_no_token + "</b> record no token<br><b>" + rows.length + "</b> waiting on a launch, ranked";
  $("foot-left").innerHTML = "Source: " + esc(D.source) + "<br>Snapshot sha256 " + esc(String(D.snapshot_sha256).slice(0,16)) + "… · floor " + usd(D.floor_usd) + " · page loads with no network";

  /* leader */
  var lead = rows[0];
  $("lead-name").textContent = lead.name;
  $("lead-cat").textContent = (lead.category || "Uncategorised") + " · " + lead.chains.slice(0,4).join(", ") + (lead.chains.length > 4 ? " +" + (lead.chains.length-4) : "") + " · records no token for " + age(lead.age_days);
  $("lead-val").innerHTML = usd(lead.implied_value_usd) + "<small>implied value</small>";
  $("lead-band").textContent = "Model band " + usd(lead.band.low) + " – " + usd(lead.band.high) + " · risk " + lead.risk.score + "/100 · TVL " + usd(lead.tvl_usd);
  $("lead-note").textContent = "The market already pays " + lead.multiple.toFixed(2) + "× TVL for a protocol in this category (" + lead.bench.n + " token-bearing peers, median " + lead.bench.median.toFixed(2) + "×). Applied to " + usd(lead.tvl_usd) + " of TVL, adjusted for a " + (lead.change_7d >= 0 ? "+" : "") + lead.change_7d.toFixed(1) + "% week, " + age(lead.age_days) + " without a token and " + lead.chains.length + " chains.";
  $("lead-deriv").innerHTML = derivHtml(lead);

  function derivHtml(r){
    var f = r.factors;
    return '' +
      '<div class="deriv-row"><span>TVL, ' + esc(D.as_of) + '</span><span>' + usd(r.tvl_usd) + '</span></div>' +
      '<div class="deriv-row"><span>× category multiple (' + esc(r.bench.borrowed ? r.bench.asked + " via " + r.bench.cat : r.bench.cat) + ', ' + plural(r.bench.n, 'peer', 'peers') + ')</span><span>' + r.multiple.toFixed(3) + '×</span></div>' +
      '<div class="deriv-row"><span>× momentum (7d ' + (r.change_7d==null?"n/a":pct(r.change_7d)) + ')</span><span>' + f.momentum.toFixed(3) + '</span></div>' +
      '<div class="deriv-row"><span>× seasoning (' + age(r.age_days) + ' without a token)</span><span>' + f.seasoning.toFixed(3) + '</span></div>' +
      '<div class="deriv-row"><span>× breadth (' + r.chains.length + ' chains)</span><span>' + f.breadth.toFixed(3) + '</span></div>' +
      '<div class="deriv-eq"><span>Implied value at launch</span><b>' + usd(r.implied_value_usd) + '</b></div>';
  }

  /* filter options */
  var cats = {}, chains = {};
  rows.forEach(function(r){
    cats[r.category || "Uncategorised"] = (cats[r.category || "Uncategorised"] || 0) + 1;
    r.chains.forEach(function(ch){ chains[ch] = (chains[ch] || 0) + 1; });
  });
  Object.keys(cats).sort(function(a,b){ return cats[b]-cats[a]; }).forEach(function(k){
    var o = document.createElement("option"); o.value = k; o.textContent = k + " (" + cats[k] + ")"; $("cat").appendChild(o);
  });
  Object.keys(chains).sort(function(a,b){ return chains[b]-chains[a] || a.localeCompare(b); }).slice(0,60).forEach(function(k){
    var o = document.createElement("option"); o.value = k; o.textContent = k + " (" + chains[k] + ")"; $("chain").appendChild(o);
  });

  /* render */
  var state = { q:"", cat:"", chain:"", risk:100, wl:false, sort:"value", open:null };

  function view(){
    var out = rows.filter(function(r){
      if (state.wl && !r.watchlist) return false;
      if (state.cat && (r.category || "Uncategorised") !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (r.risk.score > state.risk) return false;
      if (state.q){
        var q = state.q.toLowerCase();
        var hay = (r.name + " " + r.slug + " " + (r.category||"") + " " + r.chains.join(" ")).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    var s = state.sort;
    out.sort(function(a,b){
      if (s === "value") return b.implied_value_usd - a.implied_value_usd;
      if (s === "riskadj") return (b.implied_value_usd*(1-b.risk.score/120)) - (a.implied_value_usd*(1-a.risk.score/120));
      if (s === "growth") return (b.change_7d == null ? -999 : b.change_7d) - (a.change_7d == null ? -999 : a.change_7d);
      if (s === "tvl") return b.tvl_usd - a.tvl_usd;
      if (s === "risk") return a.risk.score - b.risk.score || b.implied_value_usd - a.implied_value_usd;
      if (s === "age") return (b.age_days == null ? -1 : b.age_days) - (a.age_days == null ? -1 : a.age_days);
      return 0;
    });
    return out;
  }

  function render(){
    var list = view();
    var max = rows[0].implied_value_usd;
    var html = "";
    for (var i = 0; i < list.length; i++){
      var r = list[i];
      html += '<tr tabindex="0" data-slug="' + esc(r.slug) + '" aria-label="' + esc(r.name) + ', implied value ' + usd(r.implied_value_usd) + '">' +
        '<td class="rk num">' + r.rank + '</td>' +
        '<td><div class="nm">' + esc(r.name) + (r.watchlist ? '<span class="pill wl">watchlist</span>' : '') + '</div>' +
          '<div class="slug">' + esc(r.slug) + '</div>' +
          '<div class="ch hide-sm">' + esc(r.chains.slice(0,3).join(" · ")) + (r.chains.length>3 ? ' +' + (r.chains.length-3) : '') + '</div></td>' +
        '<td class="cat hide-sm">' + esc(r.category || "Uncategorised") + '</td>' +
        '<td class="r num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="r num hide-sm ' + pctClass(r.change_7d) + '">' + pct(r.change_7d) + '</td>' +
        '<td class="r age hide-sm">' + age(r.age_days) + '</td>' +
        '<td class="r num">' + r.multiple.toFixed(2) + '×</td>' +
        '<td class="r num val">' + usd(r.implied_value_usd) + '<div class="bar"><i style="width:' + Math.max(2, Math.round(100*r.implied_value_usd/max)) + '%"></i></div></td>' +
        '<td class="r"><span class="risk"><span class="dot' + riskClass(r.risk.score) + '"></span><span class="num">' + r.risk.score + '</span></span></td>' +
      '</tr>';
    }
    $("rows").innerHTML = html;
    $("empty").hidden = list.length > 0;
    $("count").innerHTML = "<b>" + list.length + "</b> of " + rows.length + " · " + usd(list.reduce(function(a,r){ return a + r.implied_value_usd; }, 0)) + " implied";
  }

  /* Why this rank: the same product, read back as dollars per step, plus what moves it by a tenth. */
  function whyHtml(ex){
    if (!ex) return '<p class="note">This row carries no breakdown: the page was built without one.</p>';
    var steps = ex.steps.map(function(s){
      var sign = s.delta_usd > 0 ? "+" : "";
      var delta = s.key === "tvl" ? esc(usd(s.running_usd)) : sign + esc(usd(s.delta_usd));
      return '<tr class="why-row ' + s.tone + '">' +
        '<td>' + (s.key === "tvl" ? esc(s.label) : "× " + s.factor.toFixed(3)) + '</td>' +
        '<td class="why-d">' + esc(s.detail) + '</td>' +
        '<td class="r num">' + delta + '</td>' +
        '<td class="r num">' + esc(usd(s.running_usd)) + '</td>' +
      '</tr>';
    }).join("");
    var dials = (ex.sensitivity || []).map(function(d){
      return '<li><span>' + esc(d.label) + '</span><b>' + (d.delta_usd >= 0 ? "+" : "") + esc(usd(d.delta_usd)) + '</b></li>';
    }).join("");
    return '' +
      '<p class="why-head">' + esc(ex.headline) + '</p>' +
      '<table class="why"><tbody>' + steps + '</tbody></table>' +
      '<ul class="dials">' + dials + '</ul>' +
      '<p class="note" style="margin:8px 0 0">' + esc(ex.reading) + '</p>';
  }

  /* The view as a spreadsheet: the rows on screen, in the order on screen, with the columns a reader
     would sort. Built in the page so the export carries no request of its own. */
  function csvFor(list){
    var head = ["rank","slug","name","category","chains","tvl_usd","change_7d","age_days","multiple","implied_value_usd","risk","watchlist"];
    var lines = [head.join(",")];
    list.forEach(function(r){
      var cells = [r.rank, r.slug, r.name, r.category || "", (r.chains || []).join(" | "), r.tvl_usd,
        r.change_7d == null ? "" : r.change_7d, r.age_days == null ? "" : r.age_days, r.multiple,
        r.implied_value_usd, r.risk.score, r.watchlist ? "yes" : "no"];
      lines.push(cells.map(function(v){
        var s = String(v);
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(","));
    });
    return lines.join("\n") + "\n";
  }

  function exportView(){
    var list = view();
    var blob = new Blob([csvFor(list)], { type: "text/csv;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "token-radar-" + D.as_of + ".csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function(){ URL.revokeObjectURL(url); }, 2000);
    var btn = $("csv");
    if (btn){
      btn.textContent = "Exported " + list.length + " rows";
      setTimeout(function(){ btn.textContent = "Export the view as CSV"; }, 1800);
    }
  }

  function open(slug){
    var r = null;
    for (var i = 0; i < rows.length; i++) if (rows[i].slug === slug) { r = rows[i]; break; }
    if (!r) return;
    state.open = slug;
    $("d-rank").textContent = "Rank " + r.rank + " of " + rows.length + (r.watchlist ? " · on the watchlist" : "");
    $("d-name").textContent = r.name;
    $("d-cat").textContent = (r.category || "Uncategorised") + " · " + r.chains.join(", ");

    var cmp = peers.filter(function(p){ return p.category === r.category || p.category === r.bench.cat; })
                  .sort(function(a,b){ return b.mcap_usd - a.mcap_usd; }).slice(0,5);
    var peerHtml = cmp.length
      ? '<table class="peers"><tbody>' + cmp.map(function(p){
          return '<tr><td>' + esc(p.name) + '</td><td class="r">' + p.multiple.toFixed(2) + '×</td><td class="r">' + usd(p.mcap_usd) + '</td></tr>';
        }).join("") + '</tbody></table><p class="note" style="margin:8px 0 0">Token-bearing comparables: what the market already pays per dollar of their TVL.</p>'
      : '<p class="note">No token-bearing comparable in this category; the benchmark falls back to the snapshot-wide median of ' + D.model.multiple.global_median.toFixed(2) + '×.</p>';

    var riskHtml = r.risk.parts.map(function(p){
      return '<li><span>' + esc(p.k) + '</span><b>+' + p.pts + '</b></li>';
    }).join("") + '<li><span>Total</span><b>' + r.risk.score + '/100</b></li>';

    $("d-body").innerHTML = '' +
      '<h3>The valuation, step by step</h3>' +
      '<div class="calc">' +
        usd(r.tvl_usd) + ' TVL<br>' +
        '× <b>' + r.multiple.toFixed(3) + '</b> <span>category multiple (' + esc(r.bench.borrowed ? r.bench.asked + " via " + r.bench.cat : r.bench.cat) + ', ' + plural(r.bench.n, 'peer', 'peers') + ')</span><br>' +
        '× <b>' + r.factors.momentum.toFixed(3) + '</b> <span>momentum, 7d ' + (r.change_7d==null?"unreported":pct(r.change_7d)) + '</span><br>' +
        '× <b>' + r.factors.seasoning.toFixed(3) + '</b> <span>seasoning, ' + age(r.age_days) + ' without a token</span><br>' +
        '× <b>' + r.factors.breadth.toFixed(3) + '</b> <span>breadth, ' + r.chains.length + ' chains</span><br>' +
        '= <span class="amber">' + usd(r.implied_value_usd) + '</span> implied value at launch' +
      '</div>' +
      '<p class="note" style="margin:10px 0 0">Model band ' + usd(r.band.low) + ' – ' + usd(r.band.high) + ', from the 25th to 75th percentile multiple of the benchmark category.</p>' +
      '<h3>Why this rank</h3>' +
      whyHtml(D.explanations ? D.explanations[slug] : null) +
      '<h3>The record</h3>' +
      '<ul class="kv">' +
        '<li><span class="k">TVL</span><span class="v">' + usd(r.tvl_usd) + '</span></li>' +
        '<li><span class="k">7-day TVL change</span><span class="v ' + pctClass(r.change_7d) + '">' + pct(r.change_7d) + '</span></li>' +
        '<li><span class="k">Tracked since</span><span class="v">' + (r.listed_at || "unreported") + '</span></li>' +
        '<li><span class="k">Chains</span><span class="v">' + esc(r.chains.join(", ")) + '</span></li>' +
        '<li><span class="k">Token recorded</span><span class="v">none</span></li>' +
        '<li><span class="k">Peer median</span><span class="v">' + r.bench.median.toFixed(2) + '× · ' + plural(r.bench.n, 'peer', 'peers') + '</span></li>' +
        '<li><span class="k">Peer IQR</span><span class="v">' + (r.bench.n >= 3 ? r.bench.p25.toFixed(2) + '–' + r.bench.p75.toFixed(2) + '×' : 'thin, shrunk to ' + r.multiple.toFixed(2) + '×') + '</span></li>' +
      '</ul>' +
      '<h3>Risk, ' + r.risk.score + '/100</h3>' +
      '<ul class="risks">' + riskHtml + '</ul>' +
      '<h3>How to farm it</h3>' +
      '<ol class="plan">' + r.farm_steps.map(function(s){ return '<li>' + esc(s) + '</li>'; }).join("") + '</ol>' +
      '<h3>What the market pays in this category</h3>' + peerHtml +
      '<p class="note" style="margin-top:22px">' + esc(r.name) + " records no token in DefiLlama's record at " + esc(D.as_of) + '. That is not proof it has none: a protocol can carry a token its record does not show.</p>';
    if (history.replaceState) history.replaceState(null, "", "#p=" + encodeURIComponent(slug));
    $("drawer").classList.add("on");
    $("drawer").setAttribute("aria-hidden","false");
    $("scrim").classList.add("on");
    $("dclose").focus();
  }

  function close(){
    if (history.replaceState) history.replaceState(null, "", location.pathname + location.search);
    $("drawer").classList.remove("on");
    $("drawer").setAttribute("aria-hidden","true");
    $("scrim").classList.remove("on");
    state.open = null;
  }

  $("rows").addEventListener("click", function(e){
    var tr = e.target.closest("tr"); if (tr) open(tr.getAttribute("data-slug"));
  });
  $("rows").addEventListener("keydown", function(e){
    if (e.key === "Enter" || e.key === " "){ var tr = e.target.closest("tr"); if (tr){ e.preventDefault(); open(tr.getAttribute("data-slug")); } }
  });
  $("dclose").addEventListener("click", close);
  $("scrim").addEventListener("click", close);
  document.addEventListener("keydown", function(e){ if (e.key === "Escape" && state.open) close(); });
  $("q").addEventListener("input", function(e){ state.q = e.target.value; render(); });
  $("cat").addEventListener("change", function(e){ state.cat = e.target.value; render(); });
  $("chain").addEventListener("change", function(e){ state.chain = e.target.value; render(); });
  $("sort").addEventListener("change", function(e){ state.sort = e.target.value; render(); });
  $("risk").addEventListener("input", function(e){ state.risk = +e.target.value; $("riskv").textContent = state.risk; render(); });
  $("wl").addEventListener("change", function(e){ state.wl = e.target.checked; e.target.closest(".toggle").classList.toggle("on", state.wl); render(); });
  if ($("csv")) $("csv").addEventListener("click", exportView);


  function syncSticky(){ document.documentElement.style.setProperty("--ctl-h", document.getElementById("controls").offsetHeight + "px"); }
  window.addEventListener("resize", syncSticky);

  /* A view is a link: #q=…&cat=…&chain=…&risk=…&wl=1&sort=…&p=slug */
  function readHash(){
    var h = location.hash.slice(1);
    if (!h) return null;
    var parsed = {};
    h.split("&").forEach(function(pair){
      var at = pair.indexOf("=");
      if (at < 0) return;
      parsed[decodeURIComponent(pair.slice(0, at))] = decodeURIComponent(pair.slice(at + 1));
    });
    return parsed;
  }
  var initial = readHash();
  if (initial){
    if (initial.q){ state.q = initial.q; $("q").value = initial.q; }
    if (initial.cat){ state.cat = initial.cat; $("cat").value = initial.cat; }
    if (initial.chain){ state.chain = initial.chain; $("chain").value = initial.chain; }
    if (initial.risk){ state.risk = +initial.risk; $("risk").value = state.risk; $("riskv").textContent = state.risk; }
    if (initial.wl === "1"){ state.wl = true; $("wl").checked = true; $("wl").closest(".toggle").classList.add("on"); }
    if (initial.sort){ state.sort = initial.sort; $("sort").value = initial.sort; }
  }
  syncSticky();
  render();
  if (initial && initial.p) open(initial.p);
})();
