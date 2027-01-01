# Project-bound Unity startup observation, standard desktop launch and safe dialog recovery. No generic desktop input.
$ErrorActionPreference='Stop'
$dispatchAttempted=$false
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
function Reply($value){[Console]::WriteLine(($value|ConvertTo-Json -Depth 6 -Compress));exit 0}
function Canonical([string]$value){
 if([string]::IsNullOrWhiteSpace($value) -or ![IO.Path]::IsPathRooted($value)){return $null}
 return [IO.Path]::GetFullPath($value).TrimEnd('\','/')
}
try{
 $rq=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:_NORI_UNITY_STARTUP_REQUEST))|ConvertFrom-Json
 if($rq.action -notin @('inspect','enter_safe_mode','restart_standard_user','keep_scene_backups','launch_standard_user')){Reply @{status='invalid_arguments';dispatched=$false}}
 $project=Canonical $rq.projectPath
 if(!$project){Reply @{status='invalid_arguments';dispatched=$false}}
 Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class NoriUnityStartupArgs {
 [DllImport("shell32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CommandLineToArgvW(string command, out int count);
 [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
 public static string[] Split(string command) {
  int n; IntPtr p=CommandLineToArgvW(command,out n);
  if(p==IntPtr.Zero)return new string[0];
  try { string[] result=new string[n]; for(int i=0;i<n;i++)result[i]=Marshal.PtrToStringUni(Marshal.ReadIntPtr(p,i*IntPtr.Size));return result; }
  finally { LocalFree(p); }
 }
}
public static class NoriUnityDialogs {
 public class Control { public long Handle; public string Class; public string Text; public bool Enabled; }
 public delegate bool Callback(IntPtr h,IntPtr l);
 [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent,Callback f,IntPtr l);
 [DllImport("user32.dll")] static extern bool EnumWindows(Callback f,IntPtr l);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
 [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent,IntPtr child);
 [StructLayout(LayoutKind.Sequential)] struct RECT { public int L,T,R,B; }
 [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h,out RECT r);
 [DllImport("user32.dll",EntryPoint="GetWindowLongW")] static extern int GetWindowLong(IntPtr h,int index);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,System.Text.StringBuilder b,int n);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,IntPtr w,System.Text.StringBuilder b,uint flags,uint ms,out IntPtr result);
 [DllImport("user32.dll",EntryPoint="SendMessageTimeoutW")] static extern IntPtr ClickMessage(IntPtr h,uint msg,IntPtr w,IntPtr l,uint flags,uint ms,out IntPtr result);
 [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
 [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(uint access,bool inherit,uint pid);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
 [DllImport("advapi32.dll",SetLastError=true)] static extern bool OpenProcessToken(IntPtr process,uint access,out IntPtr token);
 [DllImport("advapi32.dll",SetLastError=true)] static extern bool GetTokenInformation(IntPtr token,int kind,out int value,int size,out int length);
 public static bool StandardDesktop(){
  var desktop=GetShellWindow();if(desktop==IntPtr.Zero)return false;
  uint pid;GetWindowThreadProcessId(desktop,out pid);
  var p=OpenProcess(0x1000,false,pid);if(p==IntPtr.Zero)return false;
  try{IntPtr token;if(!OpenProcessToken(p,8,out token))return false;
   try{int elevated,n;return GetTokenInformation(token,20,out elevated,4,out n)&&elevated==0;}
   finally{CloseHandle(token);}
  }finally{CloseHandle(p);}
 }
 static bool Owned(IntPtr h,uint pid){uint p;GetWindowThreadProcessId(h,out p);return p==pid;}
 static Control Read(IntPtr h){var c=new System.Text.StringBuilder(256);GetClassName(h,c,256);var b=new System.Text.StringBuilder(1600);IntPtr r;SendMessageTimeout(h,13,(IntPtr)1600,b,2,300,out r);return new Control{Handle=h.ToInt64(),Class=c.ToString(),Text=b.ToString().Trim(),Enabled=IsWindowEnabled(h)};}
 public static Control[] Windows(uint pid){var list=new System.Collections.Generic.List<Control>();EnumWindows((h,l)=>{if(Owned(h,pid)&&IsWindowVisible(h))list.Add(Read(h));return list.Count<24;},IntPtr.Zero);return list.ToArray();}
 public static Control[] Children(uint pid,long parent,bool knownStartup=false){var list=new System.Collections.Generic.List<Control>();var h=new IntPtr(parent);if(!Owned(h,pid))return list.ToArray();EnumChildWindows(h,(ch,l)=>{if(Owned(ch,pid)&&IsWindowVisible(ch)){var c=new System.Text.StringBuilder(256);GetClassName(ch,c,256);string cls=c.ToString();int style=GetWindowLong(ch,-16);if(cls=="Static"||cls=="Button"||(cls=="Edit"&&(style&0x800)!=0&&(style&0x20)==0)||(knownStartup&&cls!="Edit"))list.Add(Read(ch));}return list.Count<30;},IntPtr.Zero);return list.ToArray();}
 public static bool Enter(uint pid,long dialog,long button){var h=new IntPtr(dialog);var b=new IntPtr(button);if(!Owned(h,pid)||!Owned(b,pid)||!IsWindowVisible(h)||!IsWindowVisible(b)||!IsWindowEnabled(b))return false;var d=Read(h);var c=Read(b);if(d.Class!="#32770"||d.Text!="Enter Safe Mode?"||c.Class!="Button"||c.Text!="Enter Safe Mode")return false;var children=Children(pid,dialog,false);if(!Array.Exists(children,x=>x.Handle==button&&x.Text=="Enter Safe Mode"))return false;int id=GetDlgCtrlID(b);if(id<=0||id>65535)return false;IntPtr r;return ClickMessage(h,0x0111,new IntPtr(id),b,2,1500,out r)!=IntPtr.Zero;}
 public static bool ClickSafeStartup(uint pid,long dialog,long button,string title,string label){
  var h=new IntPtr(dialog);var b=new IntPtr(button);
  if(!((title=="Administrator Privileges Detected"&&label=="Restart as Standard User")||(title=="Scene Backup Detected"&&label=="Keep Backups")))return false;
  if(!Owned(h,pid)||!Owned(b,pid)||!IsChild(h,b)||!IsWindowVisible(h)||!IsWindowVisible(b)||!IsWindowEnabled(b))return false;
  if(Read(h).Text!=title||Read(b).Text!=label)return false;
  RECT r;if(!GetClientRect(b,out r)||r.R<=r.L||r.B<=r.T||r.R-r.L>4000||r.B-r.T>4000)return false;
  var pos=new IntPtr(((r.B-r.T)/2<<16)|((r.R-r.L)/2));IntPtr result;
  if(ClickMessage(b,0x201,new IntPtr(1),pos,2,1500,out result)==IntPtr.Zero)return false;
  return ClickMessage(b,0x202,IntPtr.Zero,pos,2,1500,out result)!=IntPtr.Zero;
 }
}
'@
 function ArgValue($arguments,[string]$name){
  for($i=0;$i-lt$arguments.Count;$i++){
   if($arguments[$i] -ieq $name -and $i+1-lt$arguments.Count){return [string]$arguments[$i+1]}
   if($arguments[$i].StartsWith($name+'=',[StringComparison]::OrdinalIgnoreCase)){return $arguments[$i].Substring($name.Length+1)}
  }
  return $null
 }
 $processes=@(Get-CimInstance Win32_Process -Filter "Name='Unity.exe'" -ErrorAction Stop)
 $matched=@(foreach($proc in $processes){
  if(!$proc.CommandLine -or !$proc.CreationDate){continue}
  $argv=[NoriUnityStartupArgs]::Split($proc.CommandLine)
  if(@($argv|Where-Object {$_ -iin @('-assetImportWorker','-batchmode','-nographics')}).Count){continue}
  $actual=Canonical (ArgValue $argv '-projectPath')
  if($actual -and $actual -ieq $project){
   [pscustomobject]@{Pid=[int]$proc.ProcessId;Start=$proc.CreationDate.ToUniversalTime().ToString('o');Log=(ArgValue $argv '-logFile')}
  }
 })
 if($rq.action-eq'launch_standard_user'){
  if($matched.Count){Reply @{status='editor_already_running';dispatched=$false;matchingEditors=$matched.Count}}
  $exe=Canonical $rq.editorPath
  if(!$exe -or [IO.Path]::GetFileName($exe)-ine'Unity.exe' -or !(Test-Path -LiteralPath $exe -PathType Leaf)){Reply @{status='invalid_arguments';dispatched=$false}}
  $node=Get-Item -LiteralPath $exe
  if(($node.Attributes-band[IO.FileAttributes]::ReparsePoint)-ne0 -or $node.VersionInfo.ProductName-notmatch'(?i)Unity'){Reply @{status='invalid_arguments';dispatched=$false}}
  try{
   if(![NoriUnityDialogs]::StandardDesktop()){Reply @{status='standard_desktop_unavailable';dispatched=$false}}
   $shell=New-Object -ComObject Shell.Application
   $hwnd=0;$desktop=$shell.Windows().FindWindowSW(0,0,8,[ref]$hwnd,1)
   if($null-eq$desktop){Reply @{status='standard_desktop_unavailable';dispatched=$false}}
  }catch{Reply @{status='standard_desktop_unavailable';dispatched=$false}}
  $dispatchAttempted=$true
  $desktop.Document.Application.ShellExecute($exe,('-projectPath "'+$project+'"'),$project,'open',1)
  Reply @{status='editor_launch_requested';dispatched=$true}
 }
 if($matched.Count-ne1){Reply @{status=if($matched.Count-gt1){'editor_identity_ambiguous'}else{'no_matching_editor'};dispatched=$false;matchingEditors=$matched.Count}}
 $match=$matched[0]
 # Use only the exact project's explicit log, or the standard Editor.log if
 # its fresh header independently identifies this project. Read bounded bytes.
 function CompilerEvidence{
  $logPath=Canonical $match.Log
  $default=$false
  if(!$logPath){$logPath=Join-Path $env:LOCALAPPDATA 'Unity\Editor\Editor.log';$default=$true}
  $allowed=$default -or $logPath.StartsWith($project+'\',[StringComparison]::OrdinalIgnoreCase)
  if(!$allowed -or !(Test-Path -LiteralPath $logPath -PathType Leaf)){return @{errors=@();logStatus='unverified_log'}}
  $node=Get-Item -LiteralPath $logPath
  if($node.LastWriteTimeUtc-lt([datetime]::Parse($match.Start).ToUniversalTime().AddSeconds(-3))){return @{errors=@();logStatus='stale_log'}}
  $cursor=$node
  while($cursor){if(($cursor.Attributes -band [IO.FileAttributes]::ReparsePoint)-ne0){return @{errors=@();logStatus='linked_log'}};$cursor=if($cursor -is [IO.FileInfo]){$cursor.Directory}else{$cursor.Parent}}
  $stream=[IO.File]::Open($logPath,[IO.FileMode]::Open,[IO.FileAccess]::Read,([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
  try{
   if($default){$head=New-Object byte[] ([int][Math]::Min(65536,$stream.Length));$n=$stream.Read($head,0,$head.Length);if([Text.Encoding]::UTF8.GetString($head,0,$n).IndexOf($project,[StringComparison]::OrdinalIgnoreCase)-lt0){return @{errors=@();logStatus='unverified_log'}}}
   $length=[int][Math]::Min(262144,$stream.Length);[void]$stream.Seek(-$length,[IO.SeekOrigin]::End);$buf=New-Object byte[] $length;$n=$stream.Read($buf,0,$length)
   $last=[Text.Encoding]::UTF8.GetString($buf,0,$n)
   $lines=@($last -split '\r?\n'|Where-Object {$_ -match '\.cs\(\d+,\d+\):\s*error\s+CS\d{4}:'}|ForEach-Object {$_.Trim().Substring(0,[Math]::Min(600,$_.Trim().Length))}|Select-Object -Unique -Last 12)
   return @{errors=$lines;logStatus='fresh_project_log'}
  }finally{$stream.Dispose()}
 }
 try{$logs=CompilerEvidence}catch{$logs=@{errors=@();logStatus='log_unavailable'}}
 $windows=[NoriUnityDialogs]::Windows([uint32]$match.Pid)
 $dialogs=@();$knownDialogs=@();$safeEditor=$false
 $safeSpecs=@{
  'Enter Safe Mode?'=@{status='safe_mode_dialog';action='enter_safe_mode';success='safe_mode_enter_requested';button='Enter Safe Mode';other=@('Ignore','Quit');body=@('compilation errors','Safe Mode')}
  'Administrator Privileges Detected'=@{status='admin_privileges_dialog';action='restart_standard_user';success='standard_user_restart_requested';button='Restart as Standard User';other=@('Ignore Warning');body=@('Administrator privileges','Restart as a standard user')}
  'Scene Backup Detected'=@{status='scene_backup_dialog';action='keep_scene_backups';success='scene_backups_keep_requested';button='Keep Backups';other=@('Delete');body=@('Scene backups','Assets/_Recovery/')}
 }
 foreach($win in $windows){
  $spec=$safeSpecs[[string]$win.Text]
  if($win.Class-eq'#32770' -or $spec){
   $children=@([NoriUnityDialogs]::Children([uint32]$match.Pid,$win.Handle,([bool]$spec -and $spec.action-ne'enter_safe_mode')))
   $buttonNames=if($spec){@($spec.button)+@($spec.other)}else{@()}
   $labels=@($children|Where-Object {$_.Text -and ($_.Class-in @('Static','Edit') -or ($spec -and $_.Text-notin$buttonNames -and $_.Class-ne'Edit'))}|ForEach-Object {$_.Text}|Select-Object -Unique -First 8)
   $buttons=@($children|Where-Object {$_.Text -and ($_.Class-eq'Button' -or ($spec -and $_.Text-in$buttonNames))}|ForEach-Object {@{label=$_.Text;enabled=$_.Enabled}})
   $dialogs+=,@{title=$win.Text;text=$labels;buttons=$buttons}
   if($spec){
    $button=@($children|Where-Object {$_.Text-ceq$spec.button -and ($spec.action-ne'enter_safe_mode' -or $_.Class-eq'Button')})
    $valid=($button.Count-eq1 -and $button[0].Enabled)
    foreach($other in $spec.other){if(@($children|Where-Object {$_.Text-ceq$other -and ($spec.action-ne'enter_safe_mode' -or $_.Class-eq'Button')}).Count-ne1){$valid=$false}}
    $combined=$labels-join' ';foreach($part in $spec.body){if($combined.IndexOf($part,[StringComparison]::OrdinalIgnoreCase)-lt0){$valid=$false}}
    if($valid){$knownDialogs+=,@{window=$win;button=$button[0];spec=$spec}}
   }
  }elseif($win.Text-match'(?i)\bSafe Mode\b'){$safeEditor=$true}
 }
 $base=@{pid=$match.Pid;processStartUtc=$match.Start;errors=$logs.errors;logStatus=$logs.logStatus;dialogs=@($dialogs|Select-Object -First 5);dispatched=$false}
 if($knownDialogs.Count-ne1 -or $dialogs.Count-ne1){
  $base.status=if($knownDialogs.Count-gt1){'editor_identity_ambiguous'}elseif($dialogs.Count){'unknown_dialog'}elseif($safeEditor){'safe_mode_editor'}else{'startup_editor_observed'}
  Reply $base
 }
 $known=$knownDialogs[0];$dialog=$known.window;$button=$known.button;$spec=$known.spec
 $dialogHandle=[string]$dialog.Handle;$buttonHandle=[string]$button.Handle
 $base.status=$spec.status;$base.windowHandle=$dialogHandle;$base.buttonHandle=$buttonHandle
 if($rq.action-eq'inspect'){Reply $base}
 $e=$rq.expected
 if($rq.action-ne$spec.action -or !$e -or $e.pid-ne$match.Pid -or $e.processStartUtc-cne$match.Start -or [string]$e.windowHandle-cne$dialogHandle -or [string]$e.buttonHandle-cne$buttonHandle){
  Reply @{status='startup_observation_changed';dispatched=$false}
 }
 $dispatchAttempted=$true
 try{
  $ok=if($spec.action-eq'enter_safe_mode'){[NoriUnityDialogs]::Enter([uint32]$match.Pid,[long]$dialogHandle,[long]$buttonHandle)}else{[NoriUnityDialogs]::ClickSafeStartup([uint32]$match.Pid,[long]$dialogHandle,[long]$buttonHandle,[string]$dialog.Text,[string]$spec.button)}
 }catch{$ok=$false}
 if(!$ok){Reply @{status='startup_action_uncertain';dispatched=$null;pid=$match.Pid;message='Safe startup action dispatch unconfirmed. Inspect before retry.'}}
 Reply @{status=$spec.success;dispatched=$true;pid=$match.Pid;message='Recognized safe action requested for the exact Unity project. Inspect actual editor state; this is not build readiness.'}
}catch{Reply @{status='startup_probe_unavailable';dispatched=if($dispatchAttempted){$null}else{$false};message='Windows UI Automation could not provide verified startup state.'}}
