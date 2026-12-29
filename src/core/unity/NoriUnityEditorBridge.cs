#if UNITY_EDITOR
// Nori project-local Editor readiness bridge. No arbitrary command execution,
// no network listener and no game/runtime behavior. Protocol v1.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using UnityEditor;
using UnityEditor.Compilation;
using UnityEngine;
namespace Nori.EditorIntegration {
 [InitializeOnLoad] internal static class NoriUnityEditorBridge {
  [Serializable] sealed class Request { public int protocol; public string requestId,instanceId,createdUtc; public bool forceCompile; }
  [Serializable] sealed class Heartbeat { public int protocol=1,pid; public string instanceId,utc; public bool isCompiling,isUpdating,isPlaying; }
  [Serializable] sealed class Receipt { public int protocol=1; public string requestId,instanceId,status,updatedUtc; public bool domainReloadObserved; public string[] errors=new string[0]; }
  static readonly string Root=Path.GetFullPath(Path.Combine(Application.dataPath,".."));
  static readonly string Base=Path.Combine(Root,"Library","NoriEditorBridge");
  static readonly string RequestFile=Path.Combine(Base,"request.json");
  static readonly string Instance;
  const string SessionInstance="Nori.UnityBridge.Instance",SessionActive="Nori.UnityBridge.Active";
  static Request active;
  static Receipt receipt;
  static double lastPulse=-10,quietSince=-1;
  static bool inRefresh,compileStarted,compileFinished;
  static string Utc()=>DateTime.UtcNow.ToString("o");
  static NoriUnityEditorBridge(){
   Instance=SessionState.GetString(SessionInstance,"");if(String.IsNullOrEmpty(Instance)){Instance=Guid.NewGuid().ToString();SessionState.SetString(SessionInstance,Instance);}
   EditorApplication.update+=Update;
   CompilationPipeline.compilationStarted+=OnCompileStarted;
   CompilationPipeline.assemblyCompilationFinished+=OnAssemblyFinished;
   CompilationPipeline.compilationFinished+=OnCompileFinished;
   // The Editor session identity survives domain reload, but not process restart.
   var id=SessionState.GetString(SessionActive,"");
   if(!String.IsNullOrEmpty(id)){
    var pending=Read<Request>(RequestFile);
    if(pending!=null&&pending.requestId==id&&pending.instanceId==Instance&&Guid.TryParseExact(id,"D",out _)){
     active=pending;receipt=Read<Receipt>(ReceiptFile(id));
     if(receipt!=null){receipt.domainReloadObserved=true;WriteReceipt();}
    }
   }
  }
  static T Read<T>(string file) where T:class {try{if(!File.Exists(file)||new FileInfo(file).Length>64000)return null;return JsonUtility.FromJson<T>(File.ReadAllText(file));}catch{return null;}}
  static string ReceiptFile(string id)=>Path.Combine(Base,"Receipts",id+".json");
  static void Write(string file,object data){
   Directory.CreateDirectory(Path.GetDirectoryName(file));
   string temp=file+"."+Guid.NewGuid().ToString("N")+".tmp";
   try{File.WriteAllText(temp,JsonUtility.ToJson(data));if(File.Exists(file))File.Replace(temp,file,null);else File.Move(temp,file);}
   finally{if(File.Exists(temp))File.Delete(temp);}
  }
  static void Pulse(){Write(Path.Combine(Base,"heartbeat.json"),new Heartbeat{pid=Process.GetCurrentProcess().Id,instanceId=Instance,utc=Utc(),isCompiling=EditorApplication.isCompiling,isUpdating=EditorApplication.isUpdating,isPlaying=EditorApplication.isPlayingOrWillChangePlaymode});}
  static void WriteReceipt(){if(receipt==null)return;receipt.updatedUtc=Utc();Write(ReceiptFile(receipt.requestId),receipt);}
  static void Finish(string status){
   receipt.status=status;WriteReceipt();
   var pending=Read<Request>(RequestFile);if(pending!=null&&pending.requestId==active.requestId)File.Delete(RequestFile);
   SessionState.EraseString(SessionActive);active=null;receipt=null;compileStarted=compileFinished=false;quietSince=-1;Pulse();
  }
  static void OnCompileStarted(object _){if(active==null)return;compileStarted=true;receipt.status="compiling";WriteReceipt();}
  static void OnAssemblyFinished(string assembly,CompilerMessage[] messages){
   if(active==null)return;var errors=new List<string>(receipt.errors??new string[0]);
   foreach(var m in messages){if(m.type!=CompilerMessageType.Error||errors.Count>=12)continue;var text=Path.GetFileName(m.file)+"("+m.line+","+m.column+"): "+m.message;if(text.Length>600)text=text.Substring(0,600);errors.Add(text);}
   receipt.errors=errors.ToArray();WriteReceipt();
  }
  static void OnCompileFinished(object _){if(active==null)return;compileFinished=true;receipt.status=receipt.errors.Length>0?"compile_error":"awaiting_domain_reload";WriteReceipt();}
  static void Update(){
   try{
    double time=EditorApplication.timeSinceStartup;
    if(time-lastPulse>=1){lastPulse=time;Pulse();}
    if(active!=null){
     if(receipt==null){receipt=new Receipt{requestId=active.requestId,instanceId=active.instanceId,status="interrupted"};Finish("interrupted");return;}
     if(receipt.status=="compile_error"&&!EditorApplication.isCompiling){Finish("compile_error");return;}
     if(EditorApplication.isCompiling||EditorApplication.isUpdating||EditorApplication.isPlayingOrWillChangePlaymode||inRefresh){quietSince=-1;return;}
     if(quietSince<0){quietSince=time;return;}if(time-quietSince<.4)return;
     // A successful compile must observe the subsequent Editor domain reload.
     // A refresh-only request can settle without compilation when no scripts changed.
     if(receipt.domainReloadObserved&&(receipt.status=="awaiting_domain_reload"||receipt.status=="compiling"||receipt.status=="refreshing")){Finish("ready");return;}
     if(!active.forceCompile&&!compileStarted&&!compileFinished&&receipt.status=="refreshing"){Finish("ready");return;}
     return;
    }
    if(EditorApplication.isCompiling||EditorApplication.isUpdating||EditorApplication.isPlayingOrWillChangePlaymode)return;
    var request=Read<Request>(RequestFile);
    if(request==null||request.protocol!=1||!Guid.TryParseExact(request.requestId,"D",out _))return;
    active=request;
    receipt=new Receipt{requestId=request.requestId,instanceId=request.instanceId,status="refreshing"};
    if(request.instanceId!=Instance){Finish("interrupted");return;}
    SessionState.SetString(SessionActive,request.requestId);WriteReceipt();
    inRefresh=true;
    try{
     AssetDatabase.Refresh(ImportAssetOptions.ForceSynchronousImport);
     if(active!=null&&request.forceCompile&&!compileStarted){receipt.status="compiling";WriteReceipt();CompilationPipeline.RequestScriptCompilation();}
    }catch(Exception e){receipt.errors=new[]{e.GetType().Name+": "+e.Message.Substring(0,Math.Min(400,e.Message.Length))};Finish("refresh_error");}
    finally{inRefresh=false;quietSince=-1;}
   }catch(Exception e){UnityEngine.Debug.LogWarning("[Nori Unity Editor Bridge] "+e.GetType().Name+": "+e.Message);}
  }
 }
}
#endif
