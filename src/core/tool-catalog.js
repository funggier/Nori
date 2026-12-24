export const TOOL_PLUGIN_IDS=Object.freeze(['LocalComputer','CreativeApps','WebAccess','EpiWeave','SearXNG']);

// One provider-neutral view of every live broker catalog. Discovery failures
// remain visible per broker and never hide tools from independent providers.
export async function readCanonicalToolCatalog(brokers,groupId){
  return Promise.all(TOOL_PLUGIN_IDS.map(async pluginId=>{
    const broker=brokers?.[pluginId];
    if(!broker||typeof broker.tools!=='function')
      return {pluginId,available:false,total:0,tools:[],error:'Broker is not installed',remediation:'Verify that the '+pluginId+' plugin package exists under this Nori installation\'s Plugins folder; restore or reinstall that package, restart Nori Core, then refresh discovery.'};
    try{
      const tools=await broker.tools(groupId,'');
      if(!Array.isArray(tools))throw new Error('Broker returned an invalid tool catalog');
      return {pluginId,available:true,total:tools.length,tools};
    }catch(error){
      return {pluginId,available:false,total:0,tools:[],error:String(error?.message||error).slice(0,350),remediation:'Check the '+pluginId+' broker installation, configuration and connection/runtime health. Use its status or connection tools when available, then refresh discovery. Other brokers remain independently available.'};
    }
  }));
}