import { app } from '../../scripts/app.js';
import { applyControls } from './controls_logic.mjs';

// Only native widgets are used. This glue changes native subgraph settings
// and bypass modes; it adds no custom drawing, panels, buttons or widgets.
app.registerExtension({
  name:'Formless.NativeControls',
  nodeCreated(node) {
    if((node.comfyClass??node.type)!=='PrimitiveBoolean')return;
    const w=node.widgets?.find(w=>w.name==='value');
    if(!w)return;
    const previous=w.callback;
    w.callback=function(...args){
      const result=previous?.apply(this,args);
      if(node.properties?.h3_exact_control)applyControls(node.graph);
      return result;
    };
  },
  afterConfigureGraph(){applyControls(app.graph);},
});
