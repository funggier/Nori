Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class NoriDialogFixture {
 [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateWindowEx(int ex,string cls,string title,uint style,int x,int y,int w,int h,IntPtr parent,IntPtr menu,IntPtr instance,IntPtr param);
 [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h,int mode);
 [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr h);
 [DllImport("user32.dll")] static extern bool PeekMessage(out MSG m,IntPtr h,uint min,uint max,uint remove);
 [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG m);
 [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref MSG m);
 [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr hwnd;public uint message;public IntPtr wParam;public IntPtr lParam; public uint time;public int x,y; }
 public static void Run(){
  IntPtr h=CreateWindowEx(0x08000080,"#32770","Nori Dialog Test",0x80C00000,-30000,-30000,250,150,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero);
  if(h==IntPtr.Zero)throw new Exception("CreateWindowEx error "+Marshal.GetLastWin32Error());
  CreateWindowEx(0,"Static","Nori test notification",0x50000000,8,8,200,36,h,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero);
  CreateWindowEx(0,"Button","Acknowledge",0x50000000,8,70,120,30,h,new IntPtr(100),IntPtr.Zero,IntPtr.Zero);
  CreateWindowEx(0,"Edit","PRIVATE-FIXTURE-DO-NOT-READ",0x50000020,8,40,200,24,h,new IntPtr(101),IntPtr.Zero,IntPtr.Zero);
  ShowWindow(h,4);Console.WriteLine(h.ToInt64());Console.Out.Flush();
  var stop=DateTime.UtcNow.AddSeconds(30);MSG m;while(DateTime.UtcNow<stop){while(PeekMessage(out m,IntPtr.Zero,0,0,1)){TranslateMessage(ref m);DispatchMessage(ref m);}System.Threading.Thread.Sleep(15);}
  DestroyWindow(h);
 }
}
"@
[NoriDialogFixture]::Run()