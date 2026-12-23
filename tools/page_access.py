"""Keyboard, screen reader and contrast fixes for the two pages whose own source is not in this repo (Tray Card, Wax Card).

build_tray_card.py applies tray() to every build, so a rebuild keeps them. Wax Card has no build script here: after
replacing wax-card/index.html, run  python3 tools/page_access.py wax-card/index.html
"""
import json, sys

JS="""<script>
/* Keyboard and screen reader access: step titles and the drop box work with Enter or Space, every control has a name.
   Kept apart from the app's own code, which does the work when these are clicked. */
(function(){
const start=()=>{
  const press=(e,f)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();f()}};
  const names=__NAMES__;
  function nameControls(){Object.entries(names).forEach(([id,t])=>{const e=document.getElementById(id);if(e)e.setAttribute('aria-label',t)});
    document.querySelectorAll('input:not([type=hidden]),select,textarea').forEach(i=>{if(i.getAttribute('aria-label')||i.title||(i.labels&&i.labels.length))return;
      const box=i.closest('.row,.slider')||i.parentElement,own=[...box.querySelectorAll('label,.lbl,.k')].find(l=>!l.querySelector('input,select')),c=(own&&own.matches('.lbl')&&own.children[0]||own||box).cloneNode(true);
      c.querySelectorAll('select,input,textarea,button,.kv').forEach(x=>x.remove());const t=(c.textContent||i.placeholder||'').replace(/\\s+/g,' ').trim();if(t)i.setAttribute('aria-label',t.slice(0,80))})}
  document.querySelectorAll('.step>h3').forEach(h=>{let t=h.querySelector('span:not(.n):not(.opt)');if(!t){t=document.createElement('span');[...h.childNodes].filter(x=>x.nodeType===3).forEach(x=>t.appendChild(x));h.insertBefore(t,h.children[1]||null)}
    t.classList.add('st');t.setAttribute('role','button');t.tabIndex=0;t.addEventListener('keydown',e=>press(e,()=>h.click()));
    const step=h.parentElement,open=()=>t.setAttribute('aria-expanded',String(step.classList.contains('active')));open();new MutationObserver(open).observe(step,{attributes:true,attributeFilter:['class']})});
  document.querySelectorAll('.drop').forEach(d=>{d.setAttribute('role','button');d.tabIndex=0;d.addEventListener('keydown',e=>press(e,()=>d.click()))});
  nameControls();
  const views=()=>document.querySelectorAll('canvas').forEach(c=>{if(!c.hasAttribute('aria-hidden')&&!c.getAttribute('aria-label')){c.setAttribute('role','img');c.setAttribute('aria-label',__VIEW__)}});
  views();let w=0;new MutationObserver(()=>{clearTimeout(w);w=setTimeout(()=>{nameControls();views()},300)}).observe(document.body,{childList:true,subtree:true});
};
if(document.readyState==='loading')addEventListener('DOMContentLoaded',start);else start();
})();
</script>
"""
def js(names, view):
    return JS.replace('__NAMES__',json.dumps(names,ensure_ascii=False)).replace('__VIEW__',json.dumps(view,ensure_ascii=False))

def _once(s, subs):
    for a, b in subs:
        assert s.count(a) == 1, (s.count(a), a)
        s = s.replace(a, b)
    return s

def _add(s, code):
    i = s.index('<script')
    return s[:i] + code + s[i:]

def tray(s):
    s = _once(s, [('--teal2:#0d9488;', '--teal2:#0f766e;'), ('.btn.pri:hover{background:var(--teal)}', '.btn.pri:hover{background:#115e59}'),
                  ('.opt{font-size:9.5px;font-weight:600;color:var(--muted);', '.opt{font-size:9.5px;font-weight:600;color:#475569;')])
    return _add(s, js({'oScan': 'Scan: see-through', 'oTray': 'Tray: see-through', 'oBlock': 'Blockout: see-through', 'oAnt': 'Opposing: see-through', 'rSec': 'Section position'},
                      '3D view of the scan and tray. Drag to turn, pinch or scroll to zoom.'))

def wax(s):
    s = _once(s, [('--muted:#5d7182;', '--muted:#54687a;')])
    return _add(s, js({'extTau': 'Outline: tighter to looser', 'extBrush': 'Brush size', 'extId': 'Tooth'}, '3D view of the scans and wax-up. Drag to turn, pinch or scroll to zoom.'))

if __name__ == '__main__':
    for p in sys.argv[1:]:
        s = open(p).read()
        assert 'Keyboard and screen reader access' not in s, p + ' already has them'
        open(p, 'w').write(tray(s) if 'tray-card' in p else wax(s))
        print('updated', p)
