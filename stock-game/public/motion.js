/* Keyed DOM updates and short, cancellable animations. No framework or polling. */
const StockUI = (() => {
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const running = new WeakMap();
  const key = node => {
    if (node.nodeType !== 1) return '';
    if (node.id) return 'id:' + node.id;
    for (const attr of ['data-motion-key','data-stock','data-event','data-control','data-host-tab','data-price','data-side']) {
      if (node.hasAttribute(attr)) return node.tagName + ':' + attr + ':' + node.getAttribute(attr);
    }
    return '';
  };
  const compatible = (a,b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName;
  function attributes(old, next) {
    for (const attr of [...old.attributes]) {
      if (attr.name === 'open' && old.tagName === 'DETAILS') continue;
      if (!next.hasAttribute(attr.name)) old.removeAttribute(attr.name);
    }
    for (const attr of [...next.attributes]) {
      if (attr.name === 'open' && old.tagName === 'DETAILS') continue;
      if (old.getAttribute(attr.name) !== attr.value) old.setAttribute(attr.name,attr.value);
    }
  }
  function morph(old, next) {
    if (old.nodeType !== 1) { if (old.nodeValue !== next.nodeValue) old.nodeValue=next.nodeValue; return; }
    const focused = old === document.activeElement;
    const value = focused && 'value' in old ? old.value : null;
    attributes(old,next);
    children(old,next);
    if (['INPUT','TEXTAREA','SELECT'].includes(old.tagName) && old.type !== 'file') {
      const desired = focused ? value : next.value;
      if (old.value !== desired) old.value=desired;
      if (old.tagName === 'INPUT' && old.checked !== next.checked) old.checked=next.checked;
    }
  }
  function children(parent, nextParent) {
    const previous=[...parent.childNodes], keyed=new Map(previous.filter(key).map(n=>[key(n),n])), used=new Set();
    let cursor=parent.firstChild;
    for (const next of [...nextParent.childNodes]) {
      const k=key(next);
      let old=k?keyed.get(k):cursor && !key(cursor) && compatible(cursor,next)?cursor:null;
      if (old && (used.has(old) || !compatible(old,next))) old=null;
      if (!old) { old=next.cloneNode(true);parent.insertBefore(old,cursor); }
      else { if(old!==cursor)parent.insertBefore(old,cursor);morph(old,next); }
      used.add(old);cursor=old.nextSibling;
    }
    for(const old of previous)if(!used.has(old))old.remove();
  }
  function animate(el, frames, duration=240) {
    if(!el || reduced() || document.visibilityState!=='visible' || !el.animate)return;
    running.get(el)?.cancel();
    const animation=el.animate(frames,{duration,easing:'cubic-bezier(.2,.75,.25,1)'});
    running.set(el,animation);
    animation.finished.then(()=>{if(running.get(el)===animation)running.delete(el);}).catch(()=>{});
  }
  function update(root, html, {enter=false,panel=null}={}) {
    const template=document.createElement('template');template.innerHTML=html;
    const snapshots=new Map();
    if(!enter && !reduced() && document.visibilityState==='visible')root.querySelectorAll('[data-motion-key]').forEach(el=>{
      snapshots.set(el.getAttribute('data-motion-key'),{el,rect:el.matches('tr,.quote-row')?el.getBoundingClientRect():null,text:el.textContent});
    });
    children(root,template.content);
    if(enter)animate(panel?root.querySelector(panel):root,[{opacity:0,transform:'translateY(7px)'},{opacity:1,transform:'translateY(0)'}],260);
    else for(const old of snapshots.values()){
      const el=old.el;
      if(!root.contains(el))continue;
      if(el.matches('tr,.quote-row')){
        const rect=el.getBoundingClientRect(),dy=old.rect.top-rect.top;
        if(Math.abs(dy)>1 && Math.abs(dy)<600)animate(el,[{transform:`translateY(${dy}px)`},{transform:'translateY(0)'}],320);
      }
      if(el.textContent!==old.text && !el.matches('tr'))animate(el,[{opacity:.45,transform:'translateY(2px)'},{opacity:1,transform:'translateY(0)'}],280);
    }
  }
  return {update,animate,reduced};
})();
