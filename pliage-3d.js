(function(){
  "use strict";

  function fmtNumber(number,digits=2){
    return Number(number||0).toLocaleString("fr-FR",{minimumFractionDigits:digits,maximumFractionDigits:digits});
  }

  function alignTaperFirstFold(front,back){
    const dx=front[1].x-back[1].x,dy=front[1].y-back[1].y;
    return back.map(point=>({x:point.x+dx,y:point.y+dy}));
  }

  function getTaperLongitudinalEdges(front,back,lengthMm){
    if(!Number.isFinite(lengthMm)||lengthMm<=0||front.length<2||front.length!==back.length)return [];
    return front.map((point,index)=>{
      const last=index===front.length-1;
      const label=index===0?"Bord extérieur A1–B1"
        :last?`Bord ${index===1?"opposé":"extérieur"} A${index}–B${index}`:`Pli ${index}`;
      const offset=Math.hypot(back[index].x-point.x,back[index].y-point.y);
      // L'écart transversal identifie le biais même si la cote arrondie
      // de l'arête est identique à la longueur finie.
      const oblique=offset>1e-6;
      return {
        index,label,oblique,
        length:Math.hypot(lengthMm,offset),
        color:oblique?"#087457":index===0||last?"#17324a":"#675084"
      };
    });
  }

  function formatTaperEdgeLength(length){
    return length.toLocaleString("fr-FR",{minimumFractionDigits:2,maximumFractionDigits:2});
  }

  function getExactProfilePoints(profile,lengths=profile.lengths){
    if(!lengths.length)return [];
    const pts=[{x:0,y:0}];
    let heading=0;
    lengths.forEach((length,i)=>{
      const len=Math.max(.1,Number(length)||.1);
      const p=pts[pts.length-1];
      pts.push({x:p.x+Math.cos(heading)*len,y:p.y+Math.sin(heading)*len});
      if(i<profile.angles.length){
        const isHem=Boolean(profile.hemmed?.[i]);
        // Le prépli à 55° reste réservé au calcul du développé dans getBendData().
        // Pour l'affichage de la pièce terminée, un pli écrasé effectue un demi-tour
        // exact de 180° : le segment suivant est donc strictement parallèle au précédent,
        // orienté en sens inverse. Le petit rayon est ajouté ensuite par
        // buildRoundedHemGeometry().
        const turn=isHem
          ? Math.PI
          : (180-Math.abs(Number(profile.angles[i])||90))*Math.PI/180;
        heading+=profile.directions[i]==="haut"?-turn:turn;
      }
    });
    return pts;
  }

  function buildRoundedHemGeometry(profile,points,radius=18){
    const source=Array.isArray(points)?points.map(point=>({...point})):[];
    if(source.length<3 || !profile.hemmed?.some(Boolean)){
      return {points:source,vertices:source.map(point=>({...point})),segments:source.slice(1).map((point,i)=>({a:{...source[i]},b:{...point}}))};
    }

    const vertices=source.map(point=>({...point}));
    const output=[{...vertices[0]}];
    const segments=[];
    const hems={};
    const arcRadius=Math.max(1.5,Number(radius)||5);

    for(let i=1;i<vertices.length;i++){
      const corner=vertices[i];
      // V96 : chaque segment démarre à la sortie réelle du pli précédent.
      segments.push({a:{...output[output.length-1]},b:{...corner}});
      output.push({...corner});

      if(i>=vertices.length-1 || !profile.hemmed?.[i-1])continue;

      const previous=vertices[i-1];
      const incomingLength=Math.hypot(corner.x-previous.x,corner.y-previous.y);
      if(incomingLength<0.001)continue;

      const ux=(corner.x-previous.x)/incomingLength;
      const uy=(corner.y-previous.y)/incomingLength;
      const turnSign=profile.directions?.[i-1]==="haut"?-1:1;
      const nx=-uy*turnSign;
      const ny=ux*turnSign;

      // Le pli écrasé fini est représenté par un véritable demi-cercle.
      // Son diamètre correspond à l'écartement visuel entre les deux épaisseurs.
      const availableIncoming=Math.max(1.5,incomingLength*.08);
      const nextLength=Math.hypot(vertices[i+1].x-corner.x,vertices[i+1].y-corner.y);
      const availableOutgoing=Math.max(1.5,nextLength*.08);
      const r=Math.max(1.5,Math.min(arcRadius,availableIncoming,availableOutgoing));
      const center={x:corner.x+nx*r,y:corner.y+ny*r};
      hems[i-1]={center:{...center},radius:r,outward:{x:ux,y:uy}};
      const startAngle=Math.atan2(corner.y-center.y,corner.x-center.x);
      const steps=24;

      for(let step=1;step<=steps;step++){
        const angle=startAngle+turnSign*Math.PI*(step/steps);
        output.push({
          x:center.x+Math.cos(angle)*r,
          y:center.y+Math.sin(angle)*r
        });
      }

      const arcEnd=output[output.length-1];
      const shiftX=arcEnd.x-corner.x;
      const shiftY=arcEnd.y-corner.y;

      // Toute la géométrie située après l'ourlet est translatée afin que le
      // segment suivant démarre réellement à la sortie du demi-cercle.
      for(let j=i+1;j<vertices.length;j++){
        vertices[j].x+=shiftX;
        vertices[j].y+=shiftY;
      }
    }

    return {points:output,vertices,segments,hems};
  }

  function render3D({ctx,w,h,profile,lengthMm,thickness,radius,endFolds,view,printing=false}){
    const {yaw:view3DYaw,pitch:view3DPitch,zoom:view3DZoom,x:view3DOffsetX,y:view3DOffsetY}=view;
    function rotate3DPoint(x,y,z){
      const cosY=Math.cos(view3DYaw),sinY=Math.sin(view3DYaw);
      const x1=x*cosY-z*sinY;
      const z1=x*sinY+z*cosY;

      const cosP=Math.cos(view3DPitch),sinP=Math.sin(view3DPitch);
      return {
        x:x1,
        y:y*cosP-z1*sinP,
        z:y*sinP+z1*cosP
      };
    }

    function project3DPoint(x,y,z,scale,originX,originY){
      const p=rotate3DPoint(x,y,z);
      return {
        x:originX+p.x*scale,
        y:originY+p.y*scale,
        depth:p.z
      };
    }
    ctx.clearRect(0,0,w,h);

    if(printing){
      ctx.fillStyle="#fff";
      ctx.fillRect(0,0,w,h);
    }else{
      const gradient=ctx.createLinearGradient(0,0,0,h);
      gradient.addColorStop(0,"#eaf6fb");
      gradient.addColorStop(1,"#cce6f2");
      ctx.fillStyle=gradient;
      ctx.fillRect(0,0,w,h);

      // Grille de fond discrète
      ctx.strokeStyle="rgba(15,98,254,.08)";
      ctx.lineWidth=1;
      for(let x=0;x<w;x+=50){
        ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke();
      }
      for(let y=0;y<h;y+=50){
        ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke();
      }
    }

    if(!profile?.lengths?.length){
      ctx.fillStyle="#425466";
      ctx.font="700 17px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";
      ctx.textAlign="center";
      ctx.fillText("Terminez le dessin pour afficher la pièce en 3D",w/2,h/2);
      return;
    }

    const points=getExactProfilePoints(profile);
    const tapered=Array.isArray(profile.endLengths)
      && profile.endLengths.length===profile.lengths.length
      && profile.endLengths.every(length=>Number.isFinite(length)&&length>=.1);
    const endPoints=tapered?alignTaperFirstFold(points,getExactProfilePoints(profile,profile.endLengths)):points;
    const longitudinal=tapered?getTaperLongitudinalEdges(points,endPoints,lengthMm):[];
    if(points.length<2)return;

    const extrusion=Math.max(10,lengthMm||1000);

    const xs=[...points,...endPoints].map(p=>p.x);
    const ys=[...points,...endPoints].map(p=>p.y);
    const minX=Math.min(...xs),maxX=Math.max(...xs);
    const minY=Math.min(...ys),maxY=Math.max(...ys);
    const profileW=Math.max(1,maxX-minX);
    const profileH=Math.max(1,maxY-minY);

    const visualDepth=Math.max(40,Math.min(extrusion,Math.max(profileW,profileH)*2.2));
    const centerPoint=p=>({
      x:p.x-(minX+maxX)/2,
      y:p.y-(minY+maxY)/2
    });
    const centeredPoints=points.map(centerPoint);
    const centeredEnd=endPoints.map(centerPoint);

    const hemRadiusModel=Math.max(1.2,Math.min(4,(radius||1)+(thickness||1)*1.2));
    const roundedGeometry3D=buildRoundedHemGeometry(profile,centeredPoints,hemRadiusModel);
    const roundedEnd=tapered?buildRoundedHemGeometry(profile,centeredEnd,hemRadiusModel):roundedGeometry3D;
    const matchingSamples=roundedGeometry3D.points.length===roundedEnd.points.length;
    const roundedModelPoints=matchingSamples?roundedGeometry3D.points:centeredPoints;
    const roundedEndPoints=matchingSamples?roundedEnd.points:centeredEnd;
    const finishedVertices3D=roundedGeometry3D.vertices;

    // V65 : géométrie réelle des plis transversaux en bout.
    // Le pli est porté par le segment principal (le plus long), qui correspond
    // au fond de la pièce dans le cas d'un bac plié sur ses quatre côtés.
    const endFolds3D=endFolds;
    let mainSegmentIndex=0;
    let mainSegmentLength=-Infinity;
    for(let i=0;i<centeredPoints.length-1;i++){
      const length=Number(profile.lengths?.[i])||Math.hypot(centeredPoints[i+1].x-centeredPoints[i].x,centeredPoints[i+1].y-centeredPoints[i].y);
      if(length>mainSegmentLength){mainSegmentLength=length;mainSegmentIndex=i;}
    }
    const mainA=centeredPoints[mainSegmentIndex];
    const mainB=centeredPoints[mainSegmentIndex+1];
    const mainDx=mainB.x-mainA.x;
    const mainDy=mainB.y-mainA.y;
    const mainLen=Math.max(.001,Math.hypot(mainDx,mainDy));
    const baseNormal={x:-mainDy/mainLen,y:mainDx/mainLen};
    function endWallModel(data,z,label,outwardZ){
      if(!data?.enabled)return null;
      let nx=baseNormal.x,ny=baseNormal.y;
      const wantsUp=data.direction!=="bas";
      if((wantsUp && ny>0)||(!wantsUp && ny<0)){nx=-nx;ny=-ny;}
      // Si le segment principal est presque vertical, le sens reste visible
      // en utilisant l'axe horizontal comme départage.
      if(Math.abs(ny)<.001 && ((wantsUp&&nx>0)||(!wantsUp&&nx<0))){nx=-nx;ny=-ny;}
      const wallEnd=z===0?centeredPoints:centeredEnd;
      const wallA=wallEnd[mainSegmentIndex],wallB=wallEnd[mainSegmentIndex+1];
      const height=Math.max(1,Number(data.height)||30);
      const interiorAngle=Math.max(1,Math.min(179,Number(data.angle)||90));
      const bendRadians=(180-interiorAngle)*Math.PI/180;
      const raisedHeight=Math.sin(bendRadians)*height;
      const depthOffset=Math.cos(bendRadians)*height*outwardZ;
      return {
        label,
        data,
        points:[
          {x:wallA.x,y:wallA.y,z},
          {x:wallB.x,y:wallB.y,z},
          {x:wallB.x+nx*raisedHeight,y:wallB.y+ny*raisedHeight,z:z+depthOffset},
          {x:wallA.x+nx*raisedHeight,y:wallA.y+ny*raisedHeight,z:z+depthOffset}
        ]
      };
    }
    const endWallModels=[
      endWallModel(endFolds3D.left,0,"PLI BOUT G",-1),
      endWallModel(endFolds3D.right,visualDepth,"PLI BOUT D",1)
    ].flatMap(wall=>{
      if(!wall?.data.lip)return [wall];
      const data=wall.data;
      let nx=baseNormal.x,ny=baseNormal.y;
      const up=data.direction!=="bas";
      if((up&&ny>0)||(!up&&ny<0)){nx=-nx;ny=-ny;}
      if(Math.abs(ny)<.001&&((up&&nx>0)||(!up&&nx<0))){nx=-nx;ny=-ny;}
      const outward=wall.label.endsWith("G")?-1:1;
      const radians=(180-data.angle+125)*Math.PI/180;
      const offset=p=>({x:p.x+nx*12*Math.sin(radians),y:p.y+ny*12*Math.sin(radians),z:p.z+outward*12*Math.cos(radians)});
      return [wall,{...wall,points:[wall.points[3],wall.points[2],offset(wall.points[2]),offset(wall.points[3])]}];
    }).filter(Boolean);

    const rotatedBounds=[];
    roundedModelPoints.forEach(p=>rotatedBounds.push(rotate3DPoint(p.x,p.y,0)));
    roundedEndPoints.forEach(p=>rotatedBounds.push(rotate3DPoint(p.x,p.y,visualDepth)));
    endWallModels.forEach(wall=>wall.points.forEach(p=>rotatedBounds.push(rotate3DPoint(p.x,p.y,p.z))));

    const minRX=Math.min(...rotatedBounds.map(p=>p.x));
    const maxRX=Math.max(...rotatedBounds.map(p=>p.x));
    const minRY=Math.min(...rotatedBounds.map(p=>p.y));
    const maxRY=Math.max(...rotatedBounds.map(p=>p.y));

    const scale=Math.min(
      Math.max(1,w-120)/Math.max(1,maxRX-minRX),
      Math.max(1,h-100)/Math.max(1,maxRY-minRY)
    )*view3DZoom;

    const originX=w/2+view3DOffsetX-(view.center?(minRX+maxRX)*scale/2:0);
    const originY=h/2+view3DOffsetY-(view.center?(minRY+maxRY)*scale/2:0);

    const front=finishedVertices3D.map(p=>project3DPoint(p.x,p.y,0,scale,originX,originY));
    const back=roundedEnd.vertices.map(p=>project3DPoint(p.x,p.y,visualDepth,scale,originX,originY));
    const frontRounded=roundedModelPoints.map(p=>project3DPoint(p.x,p.y,0,scale,originX,originY));
    const backRounded=roundedEndPoints.map(p=>project3DPoint(p.x,p.y,visualDepth,scale,originX,originY));

    // Faces latérales extrudées
    for(let i=0;i<frontRounded.length-1;i++){
      const f1=frontRounded[i],f2=frontRounded[i+1],b2=backRounded[i+1],b1=backRounded[i];
      const faceGradient=ctx.createLinearGradient(f1.x,f1.y,b1.x,b1.y);
      faceGradient.addColorStop(0,"rgba(210,225,235,.96)");
      faceGradient.addColorStop(1,"rgba(121,157,181,.92)");
      ctx.fillStyle=faceGradient;
      ctx.strokeStyle="#29465b";
      ctx.lineWidth=1.2;
      ctx.beginPath();
      ctx.moveTo(f1.x,f1.y);
      ctx.lineTo(f2.x,f2.y);
      ctx.lineTo(b2.x,b2.y);
      ctx.lineTo(b1.x,b1.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Parois relevées aux deux extrémités. La ligne rouge matérialise la
    // position exacte du pli transversal sur la pièce finie.
    endWallModels.forEach((wall,index)=>{
      const projected=wall.points.map(p=>project3DPoint(p.x,p.y,p.z,scale,originX,originY));
      const isLeftWall=wall.label.endsWith("G");
      const faceGradient=ctx.createLinearGradient(projected[0].x,projected[0].y,projected[3].x,projected[3].y);
      faceGradient.addColorStop(0,isLeftWall?"rgba(112,205,236,.94)":"rgba(139,214,238,.94)");
      faceGradient.addColorStop(1,"rgba(44,132,174,.90)");
      ctx.fillStyle=faceGradient;
      ctx.strokeStyle="#17324a";
      ctx.lineWidth=1.6;
      ctx.beginPath();
      projected.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.save();
      ctx.strokeStyle="#d62828";
      ctx.lineWidth=3;
      ctx.setLineDash([8,5]);
      ctx.beginPath();
      ctx.moveTo(projected[0].x,projected[0].y);
      ctx.lineTo(projected[1].x,projected[1].y);
      ctx.stroke();
      ctx.restore();

      const topMid={x:(projected[2].x+projected[3].x)/2,y:(projected[2].y+projected[3].y)/2};
      ctx.font="800 10px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";
      ctx.textAlign="center";
      ctx.textBaseline="bottom";
      ctx.lineWidth=3;
      ctx.strokeStyle="rgba(255,255,255,.98)";
      ctx.strokeText(wall.label,topMid.x,topMid.y-3);
      ctx.fillStyle="#17324a";
      ctx.fillText(wall.label,topMid.x,topMid.y-3);
    });

    // Arrière
    ctx.strokeStyle="rgba(41,70,91,.72)";
    ctx.lineWidth=2;
    ctx.beginPath();
    backRounded.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));
    ctx.stroke();

    // Avant
    ctx.strokeStyle="#ffffff";
    ctx.lineWidth=5;
    ctx.lineJoin="round";
    ctx.beginPath();
    frontRounded.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));
    ctx.stroke();

    ctx.strokeStyle="#17324a";
    ctx.lineWidth=1.5;
    ctx.beginPath();
    frontRounded.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));
    ctx.stroke();

    // Lignes de raccord profondeur
    ctx.strokeStyle="rgba(23,50,74,.65)";
    ctx.lineWidth=1.2;
    front.forEach((p,i)=>{
      ctx.beginPath();
      ctx.moveTo(p.x,p.y);
      ctx.lineTo(back[i].x,back[i].y);
      ctx.stroke();
    });

    longitudinal.forEach(({index,color,oblique})=>{
      ctx.save();
      ctx.strokeStyle=color;
      ctx.lineWidth=oblique?3:1.5;
      const a=front[index],b=back[index];
      ctx.beginPath();
      ctx.moveTo(a.x,a.y);
      ctx.lineTo(b.x,b.y);
      ctx.stroke();
      ctx.restore();
    });

    // V39 : suppression des points jaunes de repérage des plis en 3D.

    // ===== V45 : COTES EXTÉRIEURES SUR LE PLAN 3D =====
    // La position est calculée à l'opposé du centre visuel de la pièce :
    // les cotes CybTouch restent donc toujours du côté extérieur.
    ctx.save();
    ctx.textAlign="center";
    ctx.textBaseline="middle";

    const frontCenter={
      x:front.reduce((sum,p)=>sum+p.x,0)/Math.max(1,front.length),
      y:front.reduce((sum,p)=>sum+p.y,0)/Math.max(1,front.length)
    };

    function drawEndDimensions(vertices,lengths,end,color){
      const endCenter={
        x:vertices.reduce((sum,p)=>sum+p.x,0)/vertices.length,
        y:vertices.reduce((sum,p)=>sum+p.y,0)/vertices.length
      };
      for(let i=0;i<vertices.length-1;i++){
        const a=vertices[i], b=vertices[i+1];
        const dx=b.x-a.x, dy=b.y-a.y;
        const segLen=Math.max(1,Math.hypot(dx,dy));
        const nx=-dy/segLen, ny=dx/segLen;
        const mx=(a.x+b.x)/2, my=(a.y+b.y)/2;

        let coteRotation=Math.atan2(dy,dx);
        if(coteRotation>Math.PI/2 || coteRotation<-Math.PI/2)coteRotation+=Math.PI;
        const coteFontSize=segLen>=120?13:segLen>=70?12:segLen>=38?11:10;
        const coteOffset=segLen>=70?13:segLen>=38?17:22;

        const pointSegmentDistance3D=(px,py,s1,s2)=>{
          const vx=s2.x-s1.x,vy=s2.y-s1.y;
          const len2=vx*vx+vy*vy||1;
          const t=Math.max(0,Math.min(1,((px-s1.x)*vx+(py-s1.y)*vy)/len2));
          return Math.hypot(px-(s1.x+t*vx),py-(s1.y+t*vy));
        };
        const clearanceFor3D=(sign)=>{
          const px=mx+nx*coteOffset*sign;
          const py=my+ny*coteOffset*sign;
          let clearance=Infinity;
          for(let j=0;j<vertices.length-1;j++){
            if(j===i)continue;
            clearance=Math.min(clearance,pointSegmentDistance3D(px,py,vertices[j],vertices[j+1]));
          }
          return clearance;
        };
        const plusClearance3D=clearanceFor3D(1);
        const minusClearance3D=clearanceFor3D(-1);
        let exteriorSign;
        if(Math.abs(plusClearance3D-minusClearance3D)>1){
          exteriorSign=plusClearance3D>minusClearance3D?1:-1;
        }else{
          const normalTowardCenter=((endCenter.x-mx)*nx+(endCenter.y-my)*ny)>=0 ? 1 : -1;
          exteriorSign=-normalTowardCenter;
        }

        const cx=mx+nx*coteOffset*exteriorSign;
        const cy=my+ny*coteOffset*exteriorSign;
        const dimensionText=`${end?end+" ":""}${fmtNumber(lengths[i],end?2:1)} mm`;

        ctx.save();
        ctx.translate(cx,cy);
        ctx.rotate(coteRotation);
        ctx.textBaseline="middle";

        const markerRadius=8;
        const markerGap=5;
        ctx.font=`800 ${coteFontSize}px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif`;
        const textWidth=ctx.measureText(dimensionText).width;
        const totalWidth=markerRadius*2+markerGap+textWidth;
        const startX=-totalWidth/2;
        const markerX=startX+markerRadius;
        const textX=startX+markerRadius*2+markerGap;

        ctx.fillStyle=end?color:"#111111";
        ctx.beginPath();
        ctx.arc(markerX,0,markerRadius,0,Math.PI*2);
        ctx.fill();
        ctx.fillStyle="#ffffff";
        ctx.font="800 10px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";
        ctx.textAlign="center";
        ctx.fillText(String(i+1),markerX,.5);

        ctx.font=`800 ${coteFontSize}px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif`;
        ctx.textAlign="left";
        ctx.lineWidth=Math.max(2.5,coteFontSize*.28);
        ctx.strokeStyle="rgba(255,255,255,.98)";
        ctx.strokeText(dimensionText,textX,0);
        ctx.fillStyle=color;
        ctx.fillText(dimensionText,textX,0);
        ctx.restore();
      }
    }

    if(tapered)drawEndDimensions(back,profile.endLengths,"B","#9f281f");
    drawEndDimensions(front,profile.lengths,tapered?"A":"","#17324a");

    longitudinal.forEach(({index,label,length,color})=>{
      const a=front[index],b=back[index];
      const fraction=.3+.4*(index+.5)/longitudinal.length;
      const px=a.x+(b.x-a.x)*fraction,py=a.y+(b.y-a.y)*fraction;
      const text=`${label} · ${formatTaperEdgeLength(length)} mm`;
      ctx.save();
      ctx.font="800 12px Arial,sans-serif";
      ctx.textAlign="center";
      ctx.textBaseline="middle";
      const halfWidth=ctx.measureText(text).width/2+4;
      const tx=halfWidth*2<w?Math.max(halfWidth,Math.min(w-halfWidth,px)):w/2;
      const ty=Math.max(12,Math.min(h-12,py+(index%2===0?-1:1)*(18+7*Math.floor(index/2))));
      ctx.strokeStyle=color;
      ctx.lineWidth=1;
      ctx.beginPath();
      ctx.moveTo(px,py);
      ctx.lineTo(tx,ty);
      ctx.stroke();
      ctx.strokeStyle="white";
      ctx.lineWidth=3;
      ctx.strokeText(text,tx,ty,w-8);
      ctx.fillStyle=color;
      ctx.fillText(text,tx,ty,w-8);
      ctx.restore();
    });

    // V41 : repères alphabétiques discrets sur le plan 3D + légende séparée.
    const angleLegend3D=[];
    for(let i=1;i<front.length-1;i++){
      const p0=front[i-1], p1=front[i], p2=front[i+1];
      const v1={x:p0.x-p1.x,y:p0.y-p1.y};
      const v2={x:p2.x-p1.x,y:p2.y-p1.y};
      const l1=Math.hypot(v1.x,v1.y)||1, l2=Math.hypot(v2.x,v2.y)||1;
      let bx=v1.x/l1+v2.x/l2, by=v1.y/l1+v2.y/l2;
      let bl=Math.hypot(bx,by);
      if(bl<0.001){bx=-(v1.y/l1);by=v1.x/l1;bl=1;}
      bx/=bl;by/=bl;

      const letter=String.fromCharCode(64+i);
      const isHem=Boolean(profile.hemmed?.[i-1]);
      const value=isHem ? "ÉCRASÉ — prépli 55°" : `${fmtNumber(profile.angles[i-1],1)}°`;
      angleLegend3D.push({letter,value});

      // V46 : lettre placée à l'intérieur de la pièce.
      const inward=((frontCenter.x-p1.x)*bx+(frontCenter.y-p1.y)*by)>=0 ? 1 : -1;
      const markerX=p1.x+bx*18*inward;
      const markerY=p1.y+by*18*inward;
      ctx.fillStyle="rgba(255,255,255,.96)";
      ctx.strokeStyle="#0f62fe";
      ctx.lineWidth=1.5;
      ctx.beginPath();ctx.arc(markerX,markerY,8,0,Math.PI*2);ctx.fill();ctx.stroke();
      ctx.fillStyle="#0f62fe";
      ctx.font="800 10px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";
      ctx.fillText(letter,markerX,markerY+.5);
    }
    ctx.restore();

    // V66 : second passage de visibilité. Les deux plis restent repérables,
    // y compris lorsque l'un des relevés est situé derrière la pièce.
    endWallModels.forEach((wall,index)=>{
      const projected=wall.points.map(p=>project3DPoint(p.x,p.y,p.z,scale,originX,originY));
      const isLeftWall=wall.label.endsWith("G");
      const accent=isLeftWall?"#d62828":"#7c3aed";
      ctx.save();
      ctx.fillStyle=isLeftWall?"rgba(214,40,40,.13)":"rgba(124,58,237,.13)";
      ctx.strokeStyle=accent;
      ctx.lineWidth=3;
      ctx.setLineDash(isLeftWall?[9,4]:[3,4]);
      ctx.beginPath();
      projected.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));
      ctx.closePath();ctx.fill();ctx.stroke();
      ctx.setLineDash([]);
      const labelPoint={
        x:(projected[2].x+projected[3].x)/2,
        y:(projected[2].y+projected[3].y)/2+(isLeftWall?-8:12)
      };
      ctx.fillStyle="#fff";ctx.strokeStyle=accent;ctx.lineWidth=2;
      ctx.beginPath();ctx.arc(labelPoint.x,labelPoint.y,11,0,Math.PI*2);ctx.fill();ctx.stroke();
      ctx.fillStyle=accent;
      ctx.font="900 10px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";
      ctx.textAlign="center";ctx.textBaseline="middle";
      ctx.fillText(isLeftWall?"G":"D",labelPoint.x,labelPoint.y+.5);
      ctx.restore();
    });

    // ===== V44 : ANGLES + LONGUEUR DANS UN SEUL ENCART =====
    // La cote graphique de longueur et ses lignes d’attache sont supprimées.
    // La longueur est désormais intégrée à l’encart des angles.
    {
      ctx.save();
      const pad=9;
      const lineH=17;
      ctx.font="700 11px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";
      const legendLines=angleLegend3D.map(item=>`${item.letter}  ${item.value}`);
      legendLines.push(`Longueur  ${tapered?fmtNumber(lengthMm,2):Math.round(extrusion).toLocaleString("fr-FR")} mm`);
      if(endFolds.left.enabled)legendLines.push(`BOUT G  ${fmtNumber(endFolds.left.height,0)} mm · ${fmtNumber(endFolds.left.angle,0)}° · ${endFolds.left.direction}`);
      if(endFolds.right.enabled)legendLines.push(`BOUT D  ${fmtNumber(endFolds.right.height,0)} mm · ${fmtNumber(endFolds.right.angle,0)}° · ${endFolds.right.direction}`);
      if(endFolds.count&&Number.isFinite(endFolds.blankLength))legendLines.push(`Débit longueur  ${fmtNumber(endFolds.blankLength,1)} mm`);
      if(printing){
        ctx.restore();
        return legendLines;
      }
      const boxW=Math.max(132,...legendLines.map(line=>ctx.measureText(line).width+pad*2));
      const boxH=25+legendLines.length*lineH+7;
      const boxX=14,boxY=14;
      ctx.fillStyle="rgba(255,255,255,.94)";
      ctx.strokeStyle="rgba(15,98,254,.75)";
      ctx.lineWidth=1.2;
      ctx.beginPath();ctx.roundRect(boxX,boxY,boxW,boxH,9);ctx.fill();ctx.stroke();
      ctx.fillStyle="#17324a";
      ctx.font="800 11px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";
      ctx.textAlign="left";ctx.textBaseline="middle";
      ctx.fillText("ANGLES ET LONGUEUR",boxX+pad,boxY+14);
      ctx.font="700 11px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";
      legendLines.forEach((line,index)=>ctx.fillText(line,boxX+pad,boxY+31+index*lineH));
      ctx.restore();
    }
  }

  window.RML_PLIAGE_3D={
    render:render3D,getExactProfilePoints,buildRoundedHemGeometry,
    alignTaperFirstFold,getTaperLongitudinalEdges,formatTaperEdgeLength
  };
})();
