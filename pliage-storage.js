(() => {
  "use strict";
  const configKey="rml_pliage_supabase_config_v1";
  const defaults={
    url:"https://dbsibzcqhtecknpkkuxa.supabase.co",
    key:"sb_publishable_WE_zFh9O23cF7zEDie4L3w_JUsSb9ao",
    workspace:"RML-PLIAGE-ALU-01"
  };
  function loadConfig(){
    let saved;
    try{saved=JSON.parse(localStorage.getItem(configKey)||"{}")||{};}
    catch{saved={};}
    return {
      ...defaults,
      ...saved,
      url:saved.url||defaults.url,
      key:saved.key||defaults.key,
      workspace:(!saved.workspace||saved.workspace==="rml-pliage")?defaults.workspace:saved.workspace
    };
  }

  async function readDeliveryQuotes(signal){
    const config=loadConfig();
    const url=new URL(config.url.replace(/\/+$/,"")+"/rest/v1/rml_pliage_sync");
    url.search=new URLSearchParams({
      workspace_id:"eq."+config.workspace,
      entity_type:"in.(client,project)",
      deleted:"eq.false",
      select:"entity_type,entity_id,payload",
      order:"entity_type,entity_id"
    });
    const rows=[];
    for(let offset=0;;offset+=500){
      const response=await fetch(url,{
        signal,
        headers:{apikey:config.key,Authorization:"Bearer "+config.key,Range:offset+"-"+(offset+499)}
      });
      if(!response.ok)throw new Error("Lecture Supabase impossible ("+response.status+").");
      const page=await response.json();
      if(!Array.isArray(page))throw new Error("Réponse Supabase invalide.");
      rows.push(...page);
      const total=response.headers.get("Content-Range")?.split("/")[1];
      if(page.length<500||(total&&total!=="*"&&rows.length>=Number(total)))return rows;
    }
  }

  window.RMLPliageStorage={configKey,defaults,loadConfig,readDeliveryQuotes};
})();
