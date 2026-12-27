// Copyright Nori contributors. Apache-2.0.
// Windows Job Object owner for local user-authorized script runs.
// Not a filesystem sandbox. No child code is resumed before Job assignment.
using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;
using System.ComponentModel;

internal static class NoriJobRunner
{
    const uint CREATE_SUSPENDED=0x00000004, CREATE_NO_WINDOW=0x08000000;
    const uint STARTF_USESTDHANDLES=0x00000100, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE=0x00002000;
    const uint SYNCHRONIZE=0x00100000, HANDLE_FLAG_INHERIT=1, WAIT_OBJECT_0=0, WAIT_TIMEOUT=258;
    [StructLayout(LayoutKind.Sequential)]
    struct BasicLimit {public long PerProcessUserTimeLimit,PerJobUserTimeLimit;public uint LimitFlags;public UIntPtr MinimumWorkingSetSize,MaximumWorkingSetSize;public uint ActiveProcessLimit;public UIntPtr Affinity;public uint PriorityClass,SchedulingClass;}
    [StructLayout(LayoutKind.Sequential)]
    struct IoCounters {public ulong ReadOperationCount,WriteOperationCount,OtherOperationCount,ReadTransferCount,WriteTransferCount,OtherTransferCount;}
    [StructLayout(LayoutKind.Sequential)]
    struct ExtendedLimit {public BasicLimit BasicLimitInformation;public IoCounters IoInfo;public UIntPtr ProcessMemoryLimit,JobMemoryLimit,PeakProcessMemoryUsed,PeakJobMemoryUsed;}
    [StructLayout(LayoutKind.Sequential)]
    struct Accounting {public long TotalUserTime,TotalKernelTime,ThisPeriodTotalUserTime,ThisPeriodTotalKernelTime;public uint TotalPageFaultCount,TotalProcesses,ActiveProcesses,TotalTerminatedProcesses;}
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
    struct StartupInfo {public uint cb;public string lpReserved,lpDesktop,lpTitle;public uint dwX,dwY,dwXSize,dwYSize,dwXCountChars,dwYCountChars,dwFillAttribute,dwFlags;public ushort wShowWindow,cbReserved2;public IntPtr lpReserved2,hStdInput,hStdOutput,hStdError;}
    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo {public IntPtr hProcess,hThread;public uint dwProcessId,dwThreadId;}
    [DllImport("kernel32.dll",SetLastError=true,CharSet=CharSet.Unicode)]static extern IntPtr CreateJobObject(IntPtr attr,string name);
    [DllImport("kernel32.dll",SetLastError=true)]static extern bool SetInformationJobObject(IntPtr job,int infoClass,ref ExtendedLimit info,uint length);
    [DllImport("kernel32.dll",SetLastError=true)]static extern bool QueryInformationJobObject(IntPtr job,int infoClass,out Accounting info,uint length,IntPtr returnLength);
    [DllImport("kernel32.dll",SetLastError=true)]static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
    [DllImport("kernel32.dll",SetLastError=true)]static extern bool TerminateJobObject(IntPtr job,uint code);
    [DllImport("kernel32.dll",SetLastError=true,CharSet=CharSet.Unicode)]static extern bool CreateProcessW(string app,StringBuilder command,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref StartupInfo si,out ProcessInfo pi);
    [DllImport("kernel32.dll",SetLastError=true)]static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll",SetLastError=true)]static extern bool TerminateProcess(IntPtr process,uint code);
    [DllImport("kernel32.dll",SetLastError=true)]static extern IntPtr OpenProcess(uint access,bool inherit,uint pid);
    [DllImport("kernel32.dll",SetLastError=true)]static extern uint WaitForSingleObject(IntPtr handle,uint milliseconds);
    [DllImport("kernel32.dll",SetLastError=true)]static extern bool GetExitCodeProcess(IntPtr handle,out uint code);
    [DllImport("kernel32.dll",SetLastError=true)]static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll",SetLastError=true)]static extern IntPtr GetStdHandle(int n);
    [DllImport("kernel32.dll",SetLastError=true)]static extern bool SetHandleInformation(IntPtr handle,uint mask,uint flags);

    static void Must(bool condition,string stage){if(!condition)throw new Win32Exception(Marshal.GetLastWin32Error(),stage);}
    static bool Valid(IntPtr h){return h!=IntPtr.Zero&&h!=new IntPtr(-1);}
    static void Close(IntPtr h){if(Valid(h))CloseHandle(h);}
    // Windows argv quoting: preserve spaces, double quotes and terminal backslashes.
    static string Quote(string a){
        StringBuilder b=new StringBuilder();b.Append('"');int slash=0;
        foreach(char c in a){
            if(c=='\\'){slash++;continue;}
            if(c=='"'){b.Append('\\',slash*2+1);b.Append('"');slash=0;continue;}
            b.Append('\\',slash);slash=0;b.Append(c);
        }
        b.Append('\\',slash*2);b.Append('"');return b.ToString();
    }
    static void Save(string file,string status,uint owner,uint child,uint active,uint? exit,int? error)
    {
        if(String.IsNullOrEmpty(file))return;
        // Each helper owns its unique run directory. A short adjacent temp keeps the atomic receipt portable on Windows.
        string temp=Path.ChangeExtension(file,"tmp");
        string json="{\"contract\":\"nori.windows.job.v1\",\"status\":\""+status+"\",\"ownerPid\":"+owner+
          ",\"primaryPid\":"+child+",\"activeProcesses\":"+active+",\"primaryExitCode\":"+(exit.HasValue?exit.Value.ToString():"null")+
          ",\"win32Error\":"+(error.HasValue?error.Value.ToString():"null")+"}";
        try{
            File.WriteAllText(temp,json,new UTF8Encoding(false));
            if(File.Exists(file))File.Replace(temp,file,null);else File.Move(temp,file);
        }finally{if(File.Exists(temp))File.Delete(temp);}
    }
    static Accounting ReadJob(IntPtr job){Accounting info;Must(QueryInformationJobObject(job,1,out info,(uint)Marshal.SizeOf(typeof(Accounting)),IntPtr.Zero),"QueryJob");return info;}
    static IntPtr InheritableStd(int which)
    {
        IntPtr h=GetStdHandle(which);Must(Valid(h),"GetStdHandle");Must(SetHandleInformation(h,HANDLE_FLAG_INHERIT,HANDLE_FLAG_INHERIT),"InheritStdHandle");return h;
    }
    static int Main(string[] args)
    {
        uint ownerPid=0;string cwd=null,receipt=null;int command=-1;
        IntPtr owner=IntPtr.Zero,job=IntPtr.Zero;
        ProcessInfo pi=new ProcessInfo();bool assigned=false,resumed=false;
        try{
            for(int i=0;i<args.Length;i++){
                if(args[i]=="--"){command=i+1;break;}
                if(i+1>=args.Length)throw new ArgumentException("Missing runner argument.");
                string key=args[i],value=args[++i];
                if(key=="--owner"){if(!UInt32.TryParse(value,out ownerPid)||ownerPid==0)throw new ArgumentException("Invalid owner.");}
                else if(key=="--cwd")cwd=value;
                else if(key=="--receipt")receipt=value;
                else throw new ArgumentException("Unknown runner argument.");
            }
            if(ownerPid==0||String.IsNullOrEmpty(cwd)||String.IsNullOrEmpty(receipt)||command<0||command>=args.Length||!Path.IsPathRooted(args[command]))
                throw new ArgumentException("Runner requires owner, cwd, receipt, and absolute executable.");
            owner=OpenProcess(SYNCHRONIZE,false,ownerPid);Must(Valid(owner),"OpenOwner");
            if(WaitForSingleObject(owner,0)!=WAIT_TIMEOUT)throw new InvalidOperationException("Owner already stopped.");
            job=CreateJobObject(IntPtr.Zero,null);Must(Valid(job),"CreateJob");
            ExtendedLimit limits=new ExtendedLimit();limits.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            Must(SetInformationJobObject(job,9,ref limits,(uint)Marshal.SizeOf(typeof(ExtendedLimit))),"SetKillOnClose");
            StartupInfo si=new StartupInfo();si.cb=(uint)Marshal.SizeOf(typeof(StartupInfo));si.dwFlags=STARTF_USESTDHANDLES;
            si.hStdInput=InheritableStd(-10);si.hStdOutput=InheritableStd(-11);si.hStdError=InheritableStd(-12);
            StringBuilder cmd=new StringBuilder();for(int i=command;i<args.Length;i++){if(i>command)cmd.Append(' ');cmd.Append(Quote(args[i]));}
            Must(CreateProcessW(args[command],cmd,IntPtr.Zero,IntPtr.Zero,true,CREATE_SUSPENDED|CREATE_NO_WINDOW,IntPtr.Zero,cwd,ref si,out pi),"CreateSuspended");
            Must(AssignProcessToJobObject(job,pi.hProcess),"AssignToJob");
            assigned=true;
            if(WaitForSingleObject(owner,0)!=WAIT_TIMEOUT)throw new InvalidOperationException("Owner stopped before admission.");
            Save(receipt,"started",ownerPid,pi.dwProcessId,ReadJob(job).ActiveProcesses,null,null);
            Must(ResumeThread(pi.hThread)!=UInt32.MaxValue,"ResumePrimary");resumed=true;
            Close(pi.hThread);pi.hThread=IntPtr.Zero;
            while(true){
                uint wait=WaitForSingleObject(owner,50);
                if(wait!=WAIT_TIMEOUT){
                    Must(TerminateJobObject(job,125),"TerminateOwnerLost");
                    uint active=ReadJob(job).ActiveProcesses;
                    for(int i=0;i<100&&active!=0;i++){Thread.Sleep(30);active=ReadJob(job).ActiveProcesses;}
                    Save(receipt,"owner_lost",ownerPid,pi.dwProcessId,active,null,null);
                    return 125;
                }
                Accounting info=ReadJob(job);
                if(info.ActiveProcesses==0){
                    uint childExit;Must(GetExitCodeProcess(pi.hProcess,out childExit),"GetPrimaryExit");
                    Save(receipt,"completed",ownerPid,pi.dwProcessId,0,childExit,null);
                    return unchecked((int)childExit);
                }
            }
        }catch(Exception e){
            int code=e is Win32Exception?((Win32Exception)e).NativeErrorCode:0;
            // If assignment failed, the process is still suspended; terminate it before release.
            if(Valid(pi.hProcess)&&!assigned)TerminateProcess(pi.hProcess,125);
            if(assigned&&Valid(job))TerminateJobObject(job,125);
            try{Save(receipt,resumed?"runner_failed":"launch_failed",ownerPid,pi.dwProcessId,0,null,code);}catch{}
            Console.Error.WriteLine("Nori Job Runner: "+e.Message+" (Win32 "+code+")");return 125;
        }finally{
            Close(pi.hThread);Close(pi.hProcess);
            // Job handle is deliberately not inherited by script/descendants.
            // Closing it, including when the helper is force-killed, ends the Job.
            Close(job);Close(owner);
        }
    }
}
