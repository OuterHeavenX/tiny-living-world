// A four-by-four dollhouse. One shared cube and a small material palette per room.
export const catalog = {
  Bed:{price:100,action:'Sleep'}, Stove:{price:80,action:'Cook'}, Sofa:{price:60,action:'Read'},
  Shower:{price:90,action:'Shower'}, Toilet:{price:45,action:'Toilet'}, Plant:{price:20,action:'Garden'},
  Easel:{price:55,action:'Paint'}, Bench:{price:40,action:'Exercise'}, Desk:{price:65,action:'Repair'},
  Wall:{price:12}, Door:{price:20}, Window:{price:25}, Rug:{price:15,action:'Relax'}
};
export function createRoom(T) {
  const scene=new T.Scene(), camera=new T.OrthographicCamera(-9,9,9,-9,.1,100);
  scene.background=new T.Color(0x96c9c3);
  const sun=new T.DirectionalLight(0xfff1da,2.1); sun.position.set(4,9,5);
  scene.add(new T.HemisphereLight(0xfffdf5,0xd5b594,1.85),sun);
  const cube=new T.BoxGeometry(), colors=new Map(), rays=new T.Raycaster();
  let last, model, visible=false, visitor, avatar, companion;
  function box(parent,c,x,y,z,w,h,d) {
    if(!colors.has(c)) colors.set(c,new T.MeshStandardMaterial({color:c}));
    const m=new T.Mesh(cube,colors.get(c)); m.scale.set(w,h,d);m.position.set(x,y,z);parent.add(m);return m;
  }
  const wood=0xa26242, cream=0xffefd5, leaf=0x448763, blue=0x47879a, coral=0xdb6e52;
  function build(h,r,f) {
    if(model) scene.remove(model);
    model=new T.Group();scene.add(model);avatar=companion=null;
    const [wall,tile]=[[0xfad491,0xe5ae75],[0x8bc5af,0xb88a66],[0xc1abd3,0xe9c39d]][h.color] || [cream,wood];
    box(model,wood,0,-.35,0,12.3,.5,12.3);
    box(model,wall,0,1.6,-6,12.2,3.3,.2);box(model,wall,-6,1.6,0,.2,3.3,12);
    for(const x of [-3,3]){
      box(model,cream,x,2,-5.8,2.7,1.9,.18);
      for(const dx of [-.61,.61]) box(model,0x9dd3ef,x+dx,2,-5.68,1.1,1.58,.1);
    }
    if(h.extended) {
      box(model,wood,0,-.35,7.55,12.3,.5,3);
      box(model,wall,-6,1.6,7.5,.2,3.3,3);
    }
    for(let i=0;i<(h.extended?20:16);i++){
      const g=new T.Group();g.position.set((i%4-1.5)*3,0,(Math.floor(i/4)-1.5)*3);
      g.rotation.y=(h.rot[i]||0)*Math.PI/2;g.userData.cell=i;model.add(g);
      const b=(...args)=>box(g,...args);
      b(tile,0,-.05,0,2.97,.15,2.97);
      for (const dz of [-.75,0,.75]) b(wood,0,.026,dz,2.96,.004,.018);
      switch(h.tiles[i]){
        case 'Bed': b(wood,0,.3,0,2.1,.55,2.8);b(cream,0,.65,0,2,.3,2.7);b(blue,0,.82,.42,2.04,.22,1.9);b(cream,0,.95,-.92,1.65,.3,.6);break;
        case 'Sofa': b(coral,0,.5,0,2.6,.8,1.6);b(coral,0,1,-.7,2.6,1.2,.4);for(const x of [-1.1,1.1]) b(0xb85344,x,.9,0,.4,.7,1.6);b(cream,-.5,1.2,-.31,.65,.6,.3);break;
        case 'Shower': b(cream,0,.18,0,2,.3,2);b(blue,0,1.4,-1,2,2.8,.2);b(0x9dd3ef,-1,1.35,0,.16,2.7,2);b(cream,0,2.5,-.5,.35,.18,1);break;
        case 'Toilet': b(cream,0,.5,0,1,.95,1.4);b(blue,0,1,.1,.7,.05,.9);b(cream,0,1,-.8,1.2,1.9,.45);break;
        case 'Stove': b(cream,0,.75,0,2,1.5,1.6);b(0x394b51,0,.7,.82,1.6,.75,.06);for(const x of [-.5,.5]) b(0x394b51,x,1.55,0,.7,.1,.7);break;
        case 'Plant': b(coral,0,.45,0,1,.9,1);b(leaf,0,1.35,0,1.35,1.1,1.2);b(0x8cb84c,.2,2,0,.8,.65,.85);break;
        case 'Easel': b(wood,0,1,0,.25,2,.3);b(cream,0,1.65,0,1.8,1.55,.18);b(leaf,0,1.27,.13,1.5,.45,.1);b(coral,.34,1.98,.14,.45,.45,.1);break;
        case 'Bench': case 'Desk': {const y=h.tiles[i]==='Desk'?1.3:.65;b(wood,0,y,0,2.6,.2,1);for(const x of [-1,1])b(wood,x,y/2,0,.22,y,.9);break;}
        case 'Rug': b(coral,0,.06,0,2.7,.05,2.45);b(cream,0,.1,0,2.3,.05,2);break;
        case 'Wall': case 'Window': case 'Door': b(wall,0,1.4,-1.4,3,2.8,.18);
          if(h.tiles[i]==='Window')b(blue,0,1.6,-1.28,2,1.5,.1);
          if(h.tiles[i]==='Door')b(wood,0,1.17,-1.28,1.5,2.34,.1);break;
      }
    }
    if(f?.pet){
      const pet=companion=new T.Group();model.add(pet);pet.position.set(2,0,2);
      const fur=f.pet.endsWith('(Cat)')?0x585157:0xbb743f;
      box(pet,fur,0,.47,0,.5,.5,.94);box(pet,fur,0,.86,.4,.6,.56,.58);
      box(pet,cream,0,.75,.74,.34,.2,.18);box(pet,fur,0,.8,-.48,.12,.7,.12);
      for (const x of [-.17,.17]){
        box(pet,fur,x,1.2,.4,.16,.24,.17); box(pet,0x25252a,x,.96,.7,.08,.08,.06);
        for(const z of [-.32,.32])box(pet,fur,x,.18,z,.14,.32,.14);
      }
    }
    if (r && f?.kids) for(const [i,c] of f.kids.filter(c=>!c.id).slice(0,4).entries()) {
      const kid=r.g.clone(); kid.visible=true;kid.scale.setScalar(.6);kid.position.set(-3+i*1.1,0,3);kid.rotation.y=.3;model.add(kid);
    }
    if(r){const figure=avatar=r.g.clone();figure.visible=true;
      figure.traverse(o=>{if(o.isSprite)o.visible=false;});
      const i=f?.cell;
      figure.position.set(i==null?0:(i%4-1.5)*3+1.3,0,i==null?0:(Math.floor(i/4)-1.5)*3+.9);figure.rotation.y=.45;model.add(figure);}
  }
  return {
    get visible(){return visible;},hide(){visible=false;},invalidate(){last=null;},
    draw(renderer,h,r,f,action,time){
      if(h!==last || visitor!==r){build(h,r,f);last=h;visitor=r;}
      visible=true;
      if(companion) {
        companion.rotation.y=Math.sin(time*1.3)*.5;
        companion.position.y=action==='Play'?Math.abs(Math.sin(time*5))*.42:0;
      }
      if (avatar) {
        const body=avatar.children[0], phase=Math.sin(time*4);
        body.scale.y=1+Math.sin(time*2)*.012;
        body.rotation.x=action==='Exercise'?(.45+.35*phase):0;
        const arms=body.children.slice(-2);
        const busy=['Cook','Repair','Paint','Garden','Play','Care'].includes(action);
        arms.forEach((arm,i)=>{arm.rotation.x=busy?-1+phase*(i?.48:-.48):action==='Read'?-.8:0;});
        if(action==='Sleep' && h.tiles[f?.cell]==='Bed'){
          const i=f.cell;
          avatar.rotation.set(-Math.PI/2,0,0);
          avatar.position.set((i%4-1.5)*3,1.2,(Math.floor(i/4)-1.5)*3+1.15);
        }
      }
      const aspect=innerWidth/innerHeight, w=Math.max(9,aspect*10);
      const side=innerWidth>=900 || innerHeight<=500;
      const offset=side?Math.min(.46,390/innerWidth):0;
      const span=(side?Math.max(9/(1-offset),aspect*9):Math.max(w,aspect*15))*(h.extended?1.16:1);
      camera.left=-span*(1+offset);camera.right=span*(1-offset);
      camera.top=span/aspect*(side?1:.67);camera.bottom=camera.top-2*span/aspect;
      camera.position.set(8,15,19);camera.lookAt(0,0,h.extended?1.35:0);camera.updateProjectionMatrix();
      renderer.render(scene,camera);
    },
    pick(x,y){
      rays.setFromCamera(new T.Vector2(x/innerWidth*2-1,1-y/innerHeight*2),camera);
      for(const hit of rays.intersectObject(model)) if(hit.object.parent.userData.cell!=null)return hit.object.parent.userData.cell;
    }
  };
}
