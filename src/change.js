(function(){
  "use strict";
  var root=document.getElementById("root"),cfg=null,token=null,data=null,busy=false,err="",note="",gsi=false;
  var draft={item:"",reason:"",wish:""};
  function ss(k,v){try{return v===undefined?sessionStorage.getItem(k):sessionStorage.setItem(k,v);}catch(e){return null;}}
  function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
  function day(iso){var d=new Date(iso+"T00:00:00Z");return (d.getUTCMonth()+1)+"/"+d.getUTCDate()+"("+"일월화수목금토"[d.getUTCDay()]+")";}
  function ko(l){return String(l).replace("Math tutoring","수학 과외").replace("Science tutoring","과학 과외").replace(/ test$/i," 시험").replace(/^Math /,"수학 ").replace(/^Science /,"과학 ");}
  function when(date,time){return day(date)+(time?" "+time:"");}
  var ST={"new":["wait","시간 찾는 중"],waiting:["wait","선생님 확인 기다리는 중"],applying:["wait","바꾸는 중"],done:["ok","변경됨"],kept:["no","그대로"],withdrawn:["no","취소함"]};

  function api(payload){
    busy=true;err="";render();
    return fetch("/api/reschedule",{method:payload?"POST":"GET",
      headers:Object.assign({authorization:"Bearer "+token},payload?{"content-type":"application/json"}:{}),
      body:payload?JSON.stringify(payload):undefined})
    .then(function(r){return r.json().then(function(j){return {s:r.status,j:j};});})
    .then(function(x){
      busy=false;
      if(x.s===200){data=Object.assign(data||{},x.j);render();return true;}
      if(x.s===401||!data){token=null;data=null;try{sessionStorage.removeItem("tdb.token");}catch(e){}
        err=x.s===403?"이 구글 계정은 명단에 없어. 학교에서 쓰는 계정으로 로그인해 줘.":x.s===401?"다시 로그인해 줘.":"지금은 열 수 없어. 잠시 뒤에 다시 해 줘.";
      } else err=x.j.error||"잘 안 됐어. 다시 해 줘.";
      render();return false;
    }).catch(function(){busy=false;err="인터넷 연결을 확인하고 다시 해 줘.";render();return false;});
  }
  function button(){
    var el=document.getElementById("gsi");
    if(!el||el.dataset.on||!cfg||!window.google||!google.accounts)return;
    el.dataset.on="1";
    if(!gsi){google.accounts.id.initialize({client_id:cfg.googleClientId,callback:function(r){token=r.credential;ss("tdb.token",token);api();}});gsi=true;}
    google.accounts.id.renderButton(el,{theme:"outline",size:"large",shape:"pill",text:"signin_with",width:280,locale:"ko"});
  }
  function reqs(list,who){
    return list.map(function(r){
      var s=ST[r.status]||["no",r.status];
      return '<div class="row req"><div class="row-top"><span class="row-title">'+(who?esc(r.student_name)+" · ":"")+esc(ko(r.item_label))+'</span><span class="spacer"></span><span class="pill '+s[0]+'">'+s[1]+'</span></div>'
        +'<p>원래: '+esc(when(r.old_date,r.old_time))+'</p>'
        +(r.result?'<p><b>'+esc(r.result)+'</b></p>':'')
        +'<p>이유: '+esc(r.reason)+'</p>'+(r.wish?'<p>가능한 시간: '+esc(r.wish)+'</p>':'')
        +(!who&&(r.status==="new"||r.status==="waiting")?'<div class="actions"><button class="btn ghost sm" data-act="withdraw" data-id="'+esc(r.id)+'"'+(busy?" disabled":"")+'>신청 취소</button></div>':'')+'</div>';
    }).join("");
  }
  function render(){
    if(!token||!data){
      root.innerHTML='<div class="gate"><div class="gate-card"><h1>일정 변경 신청</h1><p>과외나 시험 시간을 바꿔야 할 때 여기서 신청해. 시험 날짜 예약할 때 쓰는 구글 계정으로 로그인하면 돼.</p>'
        +(err?'<p class="gate-err" role="alert">'+esc(err)+'</p>':'')+(busy?'<p>불러오는 중…</p>':'<div class="gate-signin" id="gsi"></div>')+'</div></div>';
      return button();
    }
    var teacher=data.me.role==="teacher",h='<div class="wrap"><header class="mast"><div><h1>일정 변경 신청</h1><p class="sub">'
      +(teacher?'학생들이 보낸 신청이에요. 확인은 이메일 답장으로 하시면 돼요.':esc(data.me.studentName)+', 바꾸고 싶은 일정을 골라서 신청해.')+'</p></div>'
      +'<button class="btn ghost sm" data-act="out">로그아웃</button></header><div class="stack">';
    if(!teacher){
      var open={};data.requests.forEach(function(r){if(["new","waiting","applying"].indexOf(r.status)>=0)open[r.item_id]=1;});
      h+='<section class="card card-pad"><div class="form"><div><label for="item">바꿀 일정</label><select id="item" data-f="item"><option value="">골라 줘</option>'
        +data.items.map(function(x){var v=x.kind+"|"+x.id;return '<option value="'+esc(v)+'"'+(draft.item===v?" selected":"")+(open[x.id]?" disabled":"")+'>'+esc(when(x.date,x.time)+" "+ko(x.label))+(open[x.id]?" (신청함)":"")+'</option>';}).join("")
        +'</select>'+(data.items.length?'':'<p class="hint">앞으로 잡힌 일정이 없어.</p>')+'</div>'
        +'<div><label for="reason">왜 바꿔야 해?</label><textarea id="reason" data-f="reason" maxlength="300" placeholder="예: 그날 아침에 병원에 가야 해요.">'+esc(draft.reason)+'</textarea></div>'
        +'<div><label for="wish">언제 가능하고, 언제 안 돼?</label><textarea id="wish" data-f="wish" maxlength="300" placeholder="예: 1/13이나 1/14 오전은 돼요. 1/15는 안 돼요.">'+esc(draft.wish)+'</textarea></div>'
        +(err?'<p class="gate-err" role="alert">'+esc(err)+'</p>':'')+(note?'<p class="hint" role="status">'+esc(note)+'</p>':'')
        +'<div class="actions"><button class="btn" data-act="apply"'+(busy?" disabled":"")+'>'+(busy?"보내는 중…":"신청하기")+'</button></div>'
        +'<p class="hint">신청해도 바로 바뀌지 않아. 선생님이 확인하면 구글 챗으로 알려 줄게. 그 전까지는 원래 시간 그대로야. 오늘이나 내일 일정이면 선생님께 직접도 말해 줘.</p></div></section>';
    }
    h+='<section><div class="sec-head"><h2>'+(teacher?"신청 목록":"내 신청")+'</h2></div>'+(data.requests.length?'<div class="rows">'+reqs(data.requests,teacher)+'</div>':'<p class="empty">아직 신청이 없어'+(teacher?"요":"")+'.</p>')+'</section>';
    root.innerHTML=h+'</div></div>';
  }
  document.addEventListener("input",function(e){var f=e.target.getAttribute("data-f");if(f)draft[f]=e.target.value;});
  document.addEventListener("click",function(e){
    var b=e.target.closest&&e.target.closest("[data-act]");if(!b||busy)return;
    var a=b.getAttribute("data-act");note="";
    if(a==="out"){token=null;data=null;err="";try{sessionStorage.removeItem("tdb.token");google.accounts.id.disableAutoSelect();}catch(x){}return render();}
    if(a==="withdraw")return api({action:"withdraw",id:b.getAttribute("data-id")}).then(function(ok){if(ok){note="신청을 취소했어. 일정은 원래 그대로야.";render();}});
    if(a==="apply"){
      if(!draft.item){err="바꿀 일정을 먼저 골라 줘.";return render();}
      if(draft.reason.trim().length<2){err="왜 바꿔야 하는지 적어 줘.";return render();}
      var p=draft.item.split("|");
      return api({action:"apply",kind:p[0],itemId:p.slice(1).join("|"),reason:draft.reason,wish:draft.wish}).then(function(ok){
        if(ok){draft={item:"",reason:"",wish:""};note="신청했어. 선생님이 확인하면 구글 챗으로 알려 줄게.";render();}});
    }
  });
  var n=0,t=setInterval(function(){button();if(gsi||++n>75)clearInterval(t);},200);
  fetch("/api/config").then(function(r){return r.json();}).then(function(c){cfg=c;token=ss("tdb.token");if(token)api();else render();})
    .catch(function(){err="지금은 열 수 없어. 잠시 뒤에 다시 해 줘.";render();});
})();
