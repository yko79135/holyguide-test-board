(function(){
  "use strict";
  var root = document.getElementById("root");
  var cfg = null, token = null, data = null, busy = false;
  var authError = "", toastMsg = "", toastTimer = null;
  var draft = {}, editRoster = false, gsiReady = false;
  /* The approved test whose date is being moved, if any: {id, date, slot, time}. */
  var resched = null;

  function ss(k,v){ try{ return v===undefined ? sessionStorage.getItem(k) : sessionStorage.setItem(k,v); }catch(e){ return null; } }
  function ssDel(k){ try{ sessionStorage.removeItem(k); }catch(e){} }

  function esc(s){
    return String(s == null ? "" : s).replace(/[&<>"']/g,function(c){
      return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];
    });
  }
  function addDays(iso,n){ var d=new Date(iso+"T00:00:00Z"); d.setUTCDate(d.getUTCDate()+n); return d.toISOString().slice(0,10); }
  function diffDays(a,b){ return Math.round((Date.parse(b+"T00:00:00Z")-Date.parse(a+"T00:00:00Z"))/86400000); }
  function fmtDate(iso){ return iso ? new Intl.DateTimeFormat("en-US",{timeZone:"UTC",weekday:"short",month:"short",day:"numeric"}).format(new Date(iso+"T00:00:00Z")) : "—"; }
  function fmtLong(iso){ return iso ? new Intl.DateTimeFormat("en-US",{timeZone:"UTC",month:"long",day:"numeric",year:"numeric"}).format(new Date(iso+"T00:00:00Z")) : "—"; }
  function dayWord(n){
    if(n===0) return "today";
    if(n===1) return "tomorrow";
    if(n<0) return Math.abs(n)+(Math.abs(n)===1?" day ago":" days ago");
    return "in "+n+" days";
  }
  function today(){ return (data && data.today) || new Date().toISOString().slice(0,10); }
  function lead(){ return (data && data.leadDays) || 7; }
  function studentById(id){
    var list = (data && data.students) || [];
    for(var i=0;i<list.length;i++){ if(list[i].id===id) return list[i]; }
    return {id:id,name:id};
  }
  function sendOn(p){ return addDays(p.test_date, -lead()); }
  function periodByN(n){
    var list = (cfg && cfg.periods) || [];
    for(var i=0;i<list.length;i++){ if(list[i].n === n) return list[i]; }
    return null;
  }
  /* One period, or two back to back (never across lunch, which sits
     after 4교시). Slot values: "3", "3-4", "other". Same rule as the
     server's _slots.js. */
  var LUNCH_AFTER = 4;
  function slotList(){
    var list = (cfg && cfg.periods) || [], out = [];
    list.forEach(function(x){
      out.push({v:String(x.n), label:x.n+"교시 · "+x.start+"–"+x.end});
      var nx = periodByN(x.n+1);
      if(nx && x.n !== LUNCH_AFTER) out.push({v:x.n+"-"+nx.n, label:x.n+"–"+nx.n+"교시 · "+x.start+"–"+nx.end+" (two periods)"});
    });
    return out;
  }
  function slotOptions(slot, date, grade){
    return '<option value="" disabled'+(slot===""?' selected':'')+'>Choose a period</option>'
      + slotList().map(function(o){
          var busyMus = musicalAt(date, o.v, grade);
          return '<option value="'+o.v+'"'+(slot===o.v?' selected':'')+(busyMus?' disabled':'')+'>'+esc(o.label)+(busyMus?' — musical practice':'')+'</option>';
        }).join("")
      + '<option value="other"'+(slot==="other"?' selected':'')+'>Other time…</option>';
  }
  /* Musical rehearsals for this student's grade (Mr. Ko, 2026-11-13). Same
     rule as the server's _musical.js: 10+ minutes of overlap blocks a slot. */
  function toMin(t){ var a=String(t).split(":"); return Number(a[0])*60+Number(a[1]); }
  function musicalAt(date, slot, grade){
    var m = String(grade||"").match(/(\d{1,2})/), list = (cfg && cfg.musical) || [];
    if(!date || !m || !slot || slot==="other") return null;
    var g = Number(m[1]), p = slotParts(slot), a = periodByN(p.period), b = p.periodEnd != null ? periodByN(p.periodEnd) : a;
    if(!a || !b) return null;
    var s = toMin(a.start), e = toMin(b.end);
    for(var i=0;i<list.length;i++){
      var r = list[i];
      if(r.d===date && r.g.indexOf(g)>=0 && Math.min(e,toMin(r.e))-Math.max(s,toMin(r.s))>=10) return r;
    }
    return null;
  }
  function slotParts(slot){
    if(!slot || slot === "other") return {period:null, periodEnd:null};
    var m = String(slot).split("-");
    return {period:Number(m[0]), periodEnd: m[1] ? Number(m[1]) : null};
  }
  function slotOf(p){
    if(p.test_period != null) return p.test_period_end != null ? p.test_period+"-"+p.test_period_end : String(p.test_period);
    return p.test_time ? "other" : "";
  }
  function whenText(p){
    var per = periodByN(p.test_period);
    var last = p.test_period_end != null ? periodByN(p.test_period_end) : null;
    if(per && last) return per.n+"–"+last.n+"교시 · "+per.start+"–"+last.end;
    if(per) return per.n+"교시 · "+per.start+"–"+per.end;
    if(p.test_time) return p.test_time;
    return "";
  }
  /* Geometry runs two test formats and the desktop will not build anything
     until it knows which. Matched on the course text the student typed, so a
     roster that says "Geometry (4th ed.)" and one that says "geometry" both
     ask the question. */
  function isGeometry(subject, course){
    return subject === "Math" && /geometry/i.test(String(course || ""));
  }
  var GEO_MODES = [
    {v:"bju", label:"BJU chapter test", hint:"The publisher's written chapter test."},
    {v:"proofs", label:"Six demonstrated chapter proofs", hint:"You prove six of this chapter's theorems."}
  ];
  function geoModeLabel(m){
    for(var i=0;i<GEO_MODES.length;i++){ if(GEO_MODES[i].v===m) return GEO_MODES[i].label; }
    return "";
  }

  function toast(m){
    toastMsg = m;
    if(toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function(){ toastMsg=""; render(); }, 4500);
    render();
  }

  function api(path, payload){
    busy = true; render();
    return fetch(path, {
      method: payload ? "POST" : "GET",
      headers: Object.assign({"authorization":"Bearer "+token}, payload ? {"content-type":"application/json"} : {}),
      body: payload ? JSON.stringify(payload) : undefined
    }).then(function(r){
      return r.json().catch(function(){ return {error:"The server sent something unreadable."}; })
        .then(function(j){ return {ok:r.ok, status:r.status, json:j}; });
    }).then(function(res){
      busy = false;
      if(res.ok){ data = res.json; return res.json; }
      if(res.status === 401){ token = null; ssDel("tdb.token"); authError = res.json.error || "Sign in again."; data = null; render(); return null; }
      if(res.status === 403 && !data){ token = null; ssDel("tdb.token"); authError = res.json.error || "You are not on this roster."; render(); return null; }
      toast(res.json.error || "That did not go through.");
      return null;
    }).catch(function(){
      busy = false;
      toast("No connection. Check your network and try again.");
      return null;
    });
  }

  function onCredential(resp){
    token = resp.credential;
    ss("tdb.token", token);
    authError = "";
    api("/api/board").then(function(d){ if(d) render(); });
  }
  function mountGoogleButton(){
    if(!window.google || !window.google.accounts || !cfg || !cfg.configured) return;
    var el = document.getElementById("gsi");
    if(!el || el.dataset.mounted) return;
    el.dataset.mounted = "1";
    if(!gsiReady){
      window.google.accounts.id.initialize({
        client_id: cfg.googleClientId,
        callback: onCredential,
        auto_select: true,
        cancel_on_tap_outside: false
      });
      gsiReady = true;
    }
    window.google.accounts.id.renderButton(el, { theme:"outline", size:"large", shape:"pill", text:"signin_with", width:280 });
    /* One Tap is deliberately NOT prompted here. Under Chrome’s FedCM both
       One Tap and the rendered button go through navigator.credentials.get(),
       and only one such request may be outstanding — One Tap won the race and
       every click on the button was silently swallowed. The button alone is
       the sign-in path now. */
    // window.google.accounts.id.prompt();
  }
  function signOut(){
    token = null; data = null; authError = ""; gsiReady = false;
    ssDel("tdb.token");
    try{ window.google.accounts.id.disableAutoSelect(); }catch(e){}
    render();
  }

  function pillFor(p){
    if(p.status === "pending") return '<span class="pill wait">Waiting for Mr. Ko</span>';
    if(p.status === "declined") return '<span class="pill no">Not approved</span>';
    if(p.sent_at) return '<span class="pill sent">Materials sent</span>';
    return '<span class="pill ok">Approved</span>';
  }
  function timeline(p){
    var t = today(), s = sendOn(p);
    var toSend = diffDays(t,s), toTest = diffDays(t,p.test_date);
    var sent = !!p.sent_at, pre = Math.max(0,toSend);
    var preFlex = Math.max(0.12, Math.min(3, pre/lead()));
    var right = sent ? "Sent "+fmtDate(p.sent_at)
      : (toSend>0 ? "Study guide + practice test go out "+fmtDate(s) : "Materials due now");
    return '<div class="tl"><div class="tl-track">'
      + (pre>0 ? '<div class="tl-seg before" style="flex:'+preFlex.toFixed(2)+'"></div>' : '')
      + '<div class="tl-dot '+(sent||toSend<=0?"done":"send")+'"></div>'
      + '<div class="tl-seg window" style="flex:1"></div><div class="tl-dot test"></div></div>'
      + '<div class="tl-labels"><span><b>'+esc(right)+'</b></span>'
      + '<span>Test '+esc(fmtDate(p.test_date))+' · '+esc(dayWord(toTest))+'</span></div></div>';
  }
  function rowHTML(p, opts){
    opts = opts || {};
    var s = studentById(p.student_id);
    var cls = p.status === "approved" ? "approved" : p.status === "pending" ? "pending" : "declined";
    var h = '<div class="row '+cls+'"><div class="row-top">';
    h += '<span class="row-title">'+esc(p.subject)+' · '+esc(p.chapter)+'</span>';
    var when = whenText(p);
    h += '<span class="row-date">'+esc(fmtLong(p.test_date))+(when ? ' · '+esc(when) : '')+'</span>';
    h += '<span class="row-who">'+(opts.showWho ? esc(s.name)+' — ' : '')+esc(p.course)+'</span>';
    h += '<span class="spacer"></span>'+pillFor(p)+'</div>';
    if(p.geometry_mode) h += '<p class="hint">Format: '+esc(geoModeLabel(p.geometry_mode))+'</p>';
    if(p.note) h += '<p class="row-note">“'+esc(p.note)+'”</p>';
    if(p.teacher_note) h += '<p class="row-note">Mr. Ko: '+esc(p.teacher_note)+'</p>';
    if(p.status === "approved") h += timeline(p);
    var files = p.files || [];
    if(p.status === "approved" && files.length){
      h += '<p class="hint">Sent: '+files.map(function(f){
        return f.link ? '<a href="'+esc(f.link)+'" target="_blank" rel="noopener">'+esc(f.name)+'</a>' : esc(f.name);
      }).join(" · ")+'</p>';
    }
    if(p.status === "approved" && cfg && cfg.calendar && !p.calendar_event_id
       && data.me && data.me.role === "teacher"){
      h += '<p class="hint warnish">This one did not make it onto your Google Calendar. Approving it again will retry.</p>';
    }
    if(p.status === "approved" && p.delivery_status === "missing"){
      h += '<p class="hint warnish">No study guide or practice test in Drive yet — Mr. Ko has been emailed.</p>';
    }
    /* What the desktop is doing about it. Without this line an approved
       test with no materials looks identical whether a build is under way
       or whether nobody ever asked for one. */
    if(p.status === "approved" && p.build && !p.sent_at){
      if(p.build.status === "pending" || p.build.status === "claimed"){
        h += '<p class="hint">Materials are being made — asked '
           + esc(fmtDate(p.build.asked_on)) + '.</p>';
      } else if(p.build.status === "refused"){
        h += '<p class="hint warnish">These could not be made: '
           + esc(p.build.reason || "no reason given") + '</p>';
      }
    }
    if(opts.actions) h += opts.actions(p);
    return h + '</div>';
  }
  function nextUpHTML(){
    var t = today();
    var up = data.proposals.filter(function(p){ return p.status==="approved" && p.test_date >= t; });
    if(!up.length) return "";
    var p = up[0], s = studentById(p.student_id);
    return '<div class="nextup"><span class="big">'+esc(s.name)+' · '+esc(p.subject)+' '+esc(p.chapter)+'</span>'
      + '<span class="meta">'+esc(fmtLong(p.test_date))
      + (whenText(p) ? ' · '+esc(whenText(p)) : '')+' · materials '
      + esc(p.sent_at ? "sent "+fmtDate(p.sent_at) : "go out "+fmtDate(sendOn(p)))+'</span>'
      + '<span class="days">'+esc(dayWord(diffDays(t,p.test_date)))+'</span></div>';
  }

  function studentView(){
    var me = data.me, s = studentById(me.studentId), t = today();
    var mine = data.proposals.filter(function(p){ return p.student_id === me.studentId; });
    var pend = mine.filter(function(p){ return p.status==="pending"; });
    var appr = mine.filter(function(p){ return p.status==="approved" && p.test_date >= t; });
    var past = mine.filter(function(p){ return p.status==="declined" || (p.status!=="pending" && p.test_date < t); }).reverse();

    var subj = draft.subject || "Math";
    var course = draft.course != null ? draft.course : (subj==="Math" ? s.math_course : s.science_course) || "";
    var early = draft.date && diffDays(t, draft.date) < lead()+1;

    var h = '<section class="card card-pad">';
    h += '<div class="sec-head"><h2>Propose a test date</h2><span class="eyebrow">Step 1 of 2</span></div><div class="form">';
    h += '<div><label>Subject</label><div class="seg">'
      + ["Math","Science"].map(function(x){ return '<button type="button" data-act="subject" data-v="'+x+'" aria-pressed="'+(subj===x)+'">'+x+'</button>'; }).join("")
      + '</div></div>';
    h += '<div class="f-row"><div><label for="f-course">Course</label>'
      + '<input id="f-course" type="text" data-field="course" value="'+esc(course)+'" placeholder="e.g. Geometry (4th ed.)"></div>'
      + '<div><label for="f-chapter">Chapter</label>'
      + '<input id="f-chapter" type="text" data-field="chapter" value="'+esc(draft.chapter||"")+'" placeholder="e.g. Ch 8"></div></div>';

    /* Geometry only. Two real formats, and the desktop cannot start making
       anything until the student says which one they are sitting. */
    if(isGeometry(subj, course)){
      h += '<div><label>How this Geometry test is taken</label><div class="seg geo-modes">'
        + GEO_MODES.map(function(m){
            return '<button type="button" data-act="geomode" data-v="'+m.v+'" aria-pressed="'
              + (draft.geometryMode===m.v)+'">'+esc(m.label)+'</button>';
          }).join("")
        + '</div><p class="hint'+(draft.geometryMode?'':' warnish')+'">'
        + (draft.geometryMode
            ? esc((GEO_MODES.filter(function(m){return m.v===draft.geometryMode;})[0]||{}).hint||"")
            : 'Pick one — Mr. Ko cannot prepare a Geometry test without it.')
        + '</p></div>';
    }
    var slot = draft.slot == null ? "" : String(draft.slot);
    var periods = (cfg && cfg.periods) || [];
    h += '<div class="f-row"><div><label for="f-date">Test date</label>'
      + '<input id="f-date" type="date" data-field="date" min="'+addDays(t,1)+'" value="'+esc(draft.date||"")+'">'
      + (draft.date ? '<p class="hint'+(early?" warnish":"")+'">'+(early
          ? 'That is less than '+(lead()+1)+' days away — your study guide would arrive late.'
          : 'Study guide + practice test would reach you '+esc(fmtDate(addDays(draft.date,-lead())))+'.')+'</p>' : '')
      + '</div><div><label for="f-slot">Class period</label>'
      + '<select id="f-slot" data-field="slot">'
      + slotOptions(slot, draft.date, studentById(data.me.studentId).grade)
      + '</select>'
      + (musicalAt(draft.date, slot, studentById(data.me.studentId).grade)
          ? '<p class="hint warnish">You have musical practice then — pick another period.</p>' : '')
      + (slot==="other"
          ? '<input type="time" data-field="time" value="'+esc(draft.time||"")+'" style="margin-top:8px">'
          : '<p class="hint">Required — Mr. Ko puts approved tests straight onto his calendar.</p>')
      + '</div></div>';
    h += '<div><label for="f-note">Anything Mr. Ko should know</label>'
      + '<input id="f-note" type="text" data-field="note" value="'+esc(draft.note||"")+'" placeholder="Optional"></div>';
    h += '<div class="actions"><button class="btn" data-act="propose"'+(busy?" disabled":"")+'>Send to Mr. Ko</button>'
      + '<span class="hint">He approves it before anything is scheduled.</span></div></div></section>';

    function acts(p){
      return p.status === "pending"
        ? '<div class="actions"><button class="btn ghost sm" data-act="withdraw" data-id="'+p.id+'">Withdraw</button></div>'
        : "";
    }
    h += '<section><div class="sec-head"><h2>Waiting on Mr. Ko</h2><span class="count">'+pend.length+'</span></div>'
      + (pend.length ? '<div class="rows">'+pend.map(function(p){ return rowHTML(p,{actions:acts}); }).join("")+'</div>' : '<p class="empty">Nothing pending.</p>')
      + '</section>';
    h += '<section><div class="sec-head"><h2>Your approved tests</h2><span class="count">'+appr.length+'</span></div>'
      + (appr.length ? '<div class="rows">'+appr.map(function(p){ return rowHTML(p,{}); }).join("")+'</div>' : '<p class="empty">No test dates approved yet.</p>')
      + '</section>';
    if(past.length){
      h += '<section><div class="sec-head"><h2>Earlier</h2><span class="count">'+past.length+'</span></div>'
        + '<div class="rows">'+past.map(function(p){ return rowHTML(p,{}); }).join("")+'</div></section>';
    }
    return h;
  }

  /* Moving an approved test keeps it approved — no trip back through
     pending. Same period picker as the student's form. */
  function reschedHTML(p){
    var r = resched, slot = r.slot == null ? "" : String(r.slot);
    var periods = (cfg && cfg.periods) || [];
    return '<div class="form resched">'
      + '<div class="f-row"><div><label for="r-date">New test date</label>'
      + '<input id="r-date" type="date" data-field="r-date" min="'+today()+'" value="'+esc(r.date||"")+'">'
      + (p.sent_at ? '<p class="hint">Materials already went out — they will not be sent again.</p>' : '')
      + '</div><div><label for="r-slot">Class period</label>'
      + '<select id="r-slot" data-field="r-slot">'
      + slotOptions(slot)
      + '</select>'
      + (slot==="other" ? '<input type="time" data-field="r-time" value="'+esc(r.time||"")+'" style="margin-top:8px">' : '')
      + '</div></div>'
      + '<div class="actions"><button class="btn sm" data-act="resched-save" data-id="'+p.id+'"'+(busy?" disabled":"")+'>Save new date</button>'
      + '<button class="btn ghost sm" data-act="resched-cancel">Cancel</button>'
      + '<span class="hint">Stays approved; the calendar event moves with it.</span></div></div>';
  }

  function teacherView(){
    var t = today();
    var pend = data.proposals.filter(function(p){ return p.status==="pending"; });
    var appr = data.proposals.filter(function(p){ return p.status==="approved" && p.test_date >= t; });
    var past = data.proposals.filter(function(p){ return p.status==="declined" || (p.status==="approved" && p.test_date < t); }).reverse();

    function acts(p){
      if(p.status === "pending"){
        return '<div class="actions">'
          + '<input type="text" data-field="tnote-'+p.id+'" placeholder="Note back to '+esc(studentById(p.student_id).name)+' (optional)" style="flex:1;min-width:180px">'
          + '<button class="btn sm" data-act="approve" data-id="'+p.id+'"'+(busy?" disabled":"")+'>Approve</button>'
          + '<button class="btn danger sm" data-act="decline" data-id="'+p.id+'"'+(busy?" disabled":"")+'>Decline</button></div>';
      }
      if(p.status === "approved"){
        /* A test that has already been sat needs nothing. A test that was
           NOT sat — illness, a closure — has to be taken off the board, or
           its row keeps that chapter reserved and the student can never
           book it again. Reopen is not that button: it makes the row
           pending, which still counts as reserved. Decline is. */
        if(resched && resched.id === p.id) return reschedHTML(p);
        var h = '<div class="actions">';
        h += '<button class="btn ghost sm" data-act="resched-open" data-id="'+p.id+'">Reschedule</button>';
        if(!p.sent_at) h += '<button class="btn ghost sm" data-act="reopen" data-id="'+p.id+'">Move back to pending</button>';
        h += '<button class="btn danger sm" data-act="decline" data-id="'+p.id+'"'+(busy?" disabled":"")+'>'
          + (p.test_date < t ? "Did not sit it — free the chapter" : "Cancel this test")
          + '</button></div>';
        return h;
      }
      return "";
    }

    var h = '<section><div class="sec-head"><h2>Awaiting your approval</h2><span class="count">'+pend.length+'</span></div>'
      + (pend.length ? '<div class="rows">'+pend.map(function(p){ return rowHTML(p,{showWho:true,actions:acts}); }).join("")+'</div>' : '<p class="empty">Nothing to approve right now.</p>')
      + '</section>';
    h += '<section><div class="sec-head"><h2>Approved schedule</h2><span class="count">'+appr.length+' upcoming</span></div>'
      + (appr.length ? '<div class="rows">'+appr.map(function(p){ return rowHTML(p,{showWho:true,actions:acts}); }).join("")+'</div>' : '<p class="empty">No approved tests on the calendar.</p>')
      + '</section>';

    h += '<section class="card card-pad"><div class="sec-head"><h2>Who gets the email</h2>'
      + '<button class="btn ghost sm" data-act="toggle-roster">'+(editRoster?"Done":"Edit")+'</button></div><div class="roster">';
    data.students.forEach(function(s){
      h += '<div class="rost-row"><div class="rost-name">'+esc(s.name)+'<span>'+esc(s.full_name||"")+' · '+esc(s.grade||"")+'</span></div><div>';
      if(editRoster){
        h += '<div class="f-row"><div><label>Email</label><input type="email" data-field="email-'+s.id+'" value="'+esc(s.email||"")+'" placeholder="student@gmail.com"></div>'
          + '<div><label>Math course</label><input type="text" data-field="math-'+s.id+'" value="'+esc(s.math_course||"")+'"></div></div>'
          + '<div class="f-row"><div><label>Science course</label><input type="text" data-field="sci-'+s.id+'" value="'+esc(s.science_course||"")+'"></div>'
          + '<div style="align-self:end"><button class="btn sm" data-act="save-student" data-id="'+s.id+'"'+(busy?" disabled":"")+'>Save '+esc(s.name)+'</button></div></div>'
          + '<p class="hint">This is the address they sign in with and the address materials go to.</p>';
      } else {
        h += '<p>'+(s.email
              ? esc(s.email)+' '+(s.email_confirmed
                  ? '<span class="verified">signed in</span>'
                  : '<span class="unverified">has not signed in yet</span>')
              : '<span class="unverified">no address yet — add one or they cannot sign in</span>')+'</p>'
          + '<p class="hint">Math: '+esc(s.math_course||"—")+' · Science: '+esc(s.science_course||"—")+'</p>';
      }
      h += '</div></div>';
    });
    h += '</div></section>';

    h += '<section class="note"><b>What happens after you approve</b><ol>'
      + '<li>The test goes onto your Google Calendar straight away.</li>'
      + '<li>Every morning a scheduled task reads this board and looks for approved tests '+lead()+' days out.</li>'
      + '<li>It looks in Drive for that chapter’s study guide (science) or practice test (math).</li>'
      + '<li>If it exists, it emails the file to the student — attached — with you on CC, and marks the test <em>Materials sent</em> here.</li>'
      + '<li>If it doesn’t exist yet, it emails you instead and keeps checking each morning.</li>'
      + '</ol>'
      + '<p class="hint">' + (data.lastRun
          ? 'Last check ran ' + esc(data.lastRun.ran_at) + ' — '
            + data.lastRun.sent + ' sent, ' + data.lastRun.missing + ' still missing'
            + (data.lastRun.failed ? ', ' + data.lastRun.failed + ' failed' : '') + '.'
          : 'No morning check has recorded a run yet.')
      + '</p></section>';

    if(past.length){
      h += '<section><div class="sec-head"><h2>Past &amp; declined</h2><span class="count">'+past.length+'</span></div>'
        + '<div class="rows">'+past.map(function(p){ return rowHTML(p,{showWho:true,actions:acts}); }).join("")+'</div></section>';
    }
    return h;
  }

  function gate(inner){
    root.innerHTML = '<div class="gate"><div class="gate-card">'+inner+'</div></div>';
  }

  function render(){
    if(!cfg){ gate('<h1>Test Date Board</h1><p>Loading…</p>'); return; }

    if(!cfg.configured){
      gate('<h1>Almost there</h1>'
        + '<p>The board is deployed, but Google sign-in has not been switched on yet. Until it is, nobody can get in.</p>'
        + '<div class="note"><b>To finish setup</b><ol>'
        + '<li>Create an OAuth client ID at <code>console.cloud.google.com/apis/credentials</code> (type: Web application).</li>'
        + '<li>Add <code>'+esc(location.origin)+'</code> as an Authorized JavaScript origin.</li>'
        + '<li>Send the client ID back to Claude, or set it as <code>GOOGLE_CLIENT_ID</code> in the Vercel project.</li>'
        + '</ol></div>');
      return;
    }

    if(!token || !data){
      gate('<h1>Test Date Board</h1>'
        + '<p>Math and science test dates for Mr. Ko’s students. Sign in with the Google account on your class roster.</p>'
        + (authError ? '<p class="gate-err">'+esc(authError)+'</p>' : '')
        + '<div class="gate-signin" id="gsi"></div>');
      mountGoogleButton();
      return;
    }

    var me = data.me;
    var names = data.students.map(function(s){ return esc(s.name); }).join("</b> and <b>");
    var h = '<div class="wrap"><header class="mast"><div><h1>Test Date Board</h1>'
      + '<p class="sub">Math &amp; science tests for <b>'+names+'</b>. '
      + 'Propose a date, Mr. Ko approves it, study materials arrive '+lead()+' days before.</p></div>'
      + '<div class="idbox"><div><div class="name">'+esc(me.role==="teacher"?"Mr. Ko":studentById(me.studentId).name)+'</div>'
      + '<div class="role">'+esc(me.email)+'</div></div>'
      + '<button class="btn ghost sm" data-act="signout">Sign out</button></div></header>';

    h += '<p class="hint" style="margin-top:14px"><a href="/change">'+(me.role==="teacher"?"Schedule change requests":"과외나 시험 시간을 바꿔야 해? 여기서 신청해")+'</a></p>';
    h += '<div class="stack">'+nextUpHTML()+(me.role==="teacher"?teacherView():studentView())+'</div>';
    h += '<footer><span>'+(busy?"Saving…":"Saved automatically")+'</span>'
      + '<span>Today is '+esc(fmtLong(today()))+' (Seoul)</span></footer></div>';
    if(toastMsg) h += '<div class="toast" role="status">'+esc(toastMsg)+'</div>';
    root.innerHTML = h;
  }

  function val(f){
    var el = document.querySelector('[data-field="'+f+'"]');
    return el ? el.value.trim() : "";
  }

  document.addEventListener("input", function(e){
    var f = e.target.getAttribute && e.target.getAttribute("data-field");
    if(!f) return;
    if(f==="course"||f==="chapter"||f==="note"||f==="time") draft[f] = e.target.value;
    /* A course edited away from Geometry must not keep a format nobody can
       sit. Re-render only when the answer actually flips, because render()
       rebuilds the whole form and would steal focus on every keystroke. */
    if(f==="course"){
      var wasGeo = !!document.querySelector('.geo-modes');
      var nowGeo = isGeometry(draft.subject||"Math", e.target.value);
      if(!nowGeo) draft.geometryMode = null;
      if(wasGeo !== nowGeo){
        render();
        /* render() replaced the node being typed into. Put the caret back
           where it was, or the student loses the rest of "Geometry (4th ed.)". */
        var back = document.getElementById("f-course");
        if(back){ back.focus(); back.setSelectionRange(back.value.length, back.value.length); }
      }
    }
    if(f==="date"){ draft.date = e.target.value; render(); }
    if(resched){
      if(f==="r-date"){ resched.date = e.target.value; }
      if(f==="r-time"){ resched.time = e.target.value; }
      if(f==="r-slot"){ resched.slot = e.target.value; if(resched.slot !== "other") resched.time = ""; render(); }
    }
    if(f==="slot"){ draft.slot = e.target.value; if(draft.slot !== "other") draft.time = ""; render(); }
  });

  document.addEventListener("click", function(e){
    var btn = e.target.closest ? e.target.closest("[data-act]") : null;
    if(!btn) return;
    var act = btn.getAttribute("data-act"), id = btn.getAttribute("data-id"), v = btn.getAttribute("data-v");

    if(act === "signout") return signOut();
    if(act === "toggle-roster"){ editRoster = !editRoster; return render(); }
    if(act === "subject"){
      var s = studentById(data.me.studentId);
      draft.subject = v;
      draft.course = (v === "Math" ? s.math_course : s.science_course) || "";
      if(!isGeometry(v, draft.course)) draft.geometryMode = null;
      return render();
    }
    if(act === "geomode"){ draft.geometryMode = v; return render(); }
    if(act === "propose"){
      var payload = {
        subject: draft.subject || "Math",
        course: draft.course != null ? draft.course : val("course"),
        chapter: draft.chapter != null ? draft.chapter : val("chapter"),
        date: draft.date || val("date"),
        note: draft.note != null ? draft.note : val("note"),
        period: slotParts(draft.slot).period,
        periodEnd: slotParts(draft.slot).periodEnd,
        time: draft.slot === "other" ? (draft.time || val("time")) : "",
        geometryMode: draft.geometryMode || null
      };
      if(!String(payload.chapter).trim()) return toast("Which chapter is the test on?");
      if(isGeometry(payload.subject, payload.course) && !payload.geometryMode){
        return toast("Choose the BJU chapter test or six demonstrated proofs.");
      }
      if(!payload.date) return toast("Pick a test date first.");
      if(!draft.slot) return toast("Pick the class period for the test.");
      if(draft.slot === "other" && !payload.time) return toast("Type the time, or pick a class period.");
      return api("/api/propose", payload).then(function(d){ if(d){ draft = {}; toast(d.autoDeclined ? d.message : "Sent to Mr. Ko."); } });
    }
    if(act === "withdraw") return api("/api/withdraw", {id:id}).then(function(d){ if(d) toast("Withdrawn."); });
    if(act === "approve" || act === "decline"){
      return api("/api/decide", {id:id, decision:act, teacherNote:val("tnote-"+id)})
        .then(function(d){ if(d) toast(act === "approve" ? "Approved." : "Declined."); });
    }
    if(act === "resched-open"){
      var rp = data.proposals.filter(function(x){ return x.id === id; })[0];
      if(!rp) return;
      resched = { id:id, date: rp.test_date >= today() ? rp.test_date : "",
                  slot: slotOf(rp),
                  time: rp.test_period != null ? "" : (rp.test_time || "") };
      return render();
    }
    if(act === "resched-cancel"){ resched = null; return render(); }
    if(act === "resched-save"){
      var rb = {
        id:id, decision:"reschedule", date: resched.date || val("r-date"),
        period: slotParts(resched.slot).period,
        periodEnd: slotParts(resched.slot).periodEnd,
        time: resched.slot === "other" ? (resched.time || val("r-time")) : ""
      };
      if(!rb.date) return toast("Pick the new test date.");
      if(!resched.slot) return toast("Pick the class period for the test.");
      if(resched.slot === "other" && !rb.time) return toast("Type the time, or pick a class period.");
      return api("/api/decide", rb).then(function(d){
        if(d){ resched = null; toast("Rescheduled to "+fmtLong(rb.date)+"."); }
      });
    }
    if(act === "reopen") return api("/api/decide", {id:id, decision:"reopen"});
    if(act === "save-student"){
      return api("/api/roster", {id:id, email:val("email-"+id), math:val("math-"+id), science:val("sci-"+id)})
        .then(function(d){ if(d) toast("Roster updated."); });
    }
  });

  var poll = setInterval(function(){
    if(window.google && window.google.accounts){ clearInterval(poll); mountGoogleButton(); }
  }, 200);
  setTimeout(function(){ clearInterval(poll); }, 15000);

  fetch("/api/config").then(function(r){ return r.json(); }).then(function(c){
    cfg = c;
    token = ss("tdb.token");
    if(token && cfg.configured){
      api("/api/board").then(function(){ render(); });
    } else {
      render();
    }
  }).catch(function(){
    cfg = {configured:false, googleClientId:""};
    render();
  });
})();
