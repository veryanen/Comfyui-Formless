// Pure orchestration of native nodes. No network, rendering, or custom widgets.
export function applyControls(graph) {
  const c=graph?.extra?.h3_exact_controls;
  if (!c) return;
  const nodes=graph._nodes ?? [];
  const find=id=>graph.getNodeById(id);
  const enabled=key=>!!nodes.find(n=>n.properties?.h3_exact_control===key)?.widgets?.find(w=>w.name==='value')?.value;
  const set=(id,name,value)=>{
    const widget=find(id)?.widgets?.find(w=>w.name===name);
    if(widget && widget.value!==value) {widget.value=value;widget.callback?.(value);}
  };
  const mode=(id,on)=>{const n=find(id);if(n)n.mode=on?0:4;};
  const edit=enabled('edit') || enabled('photo');
  c.image_nodes.forEach(id=>mode(id,edit));
  set(c.generation,'size from your picture',edit);
  set(c.writer,'write an edit',edit);
  set(c.generation,'edit lock',enabled('protect')&&!enabled('photo'));
  set(c.writer,'auto prompt',enabled('writer'));
  mode(c.writer_loader,enabled('writer'));
  mode(c.speed_lora,enabled('fast'));
  set(c.generation,'fast',enabled('fast'));
  set(c.generation,'grain cleanup',enabled('cleanup'));
  c.upscale_nodes.forEach(id=>mode(id,enabled('upscale')));
  c.photo_switches.forEach(id=>set(id,'switch',enabled('photo')));
  graph.setDirtyCanvas?.(true,true);
}
