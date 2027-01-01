"""Kill descendants when this trusted host process exits, on Windows."""
from __future__ import annotations
import os
import ctypes as c
from ctypes import wintypes as w

def own_child_lifetime():
    if os.name != "nt":
        return
    kernel = c.WinDLL("kernel32", use_last_error=True)
    class Basic(c.Structure):
        _fields_=[("per_process",c.c_int64),("per_job",c.c_int64),("flags",w.DWORD),
                  ("min_working",c.c_size_t),("max_working",c.c_size_t),("active_limit",w.DWORD),
                  ("affinity",c.c_size_t),("priority",w.DWORD),("scheduling",w.DWORD)]
    class Io(c.Structure):
        _fields_=[(n,c.c_uint64) for n in ("reads","writes","other","read_bytes","write_bytes","other_bytes")]
    class Ext(c.Structure):
        _fields_=[("basic",Basic),("io",Io),("process_limit",c.c_size_t),("job_limit",c.c_size_t),
                  ("peak_process",c.c_size_t),("peak_job",c.c_size_t)]
    kernel.CreateJobObjectW.argtypes=[c.c_void_p,w.LPCWSTR]
    kernel.CreateJobObjectW.restype=w.HANDLE
    kernel.SetInformationJobObject.argtypes=[w.HANDLE,c.c_int,c.c_void_p,w.DWORD]
    kernel.SetInformationJobObject.restype=w.BOOL
    kernel.GetCurrentProcess.restype=w.HANDLE
    kernel.AssignProcessToJobObject.argtypes=[w.HANDLE,w.HANDLE]
    kernel.AssignProcessToJobObject.restype=w.BOOL
    kernel.CloseHandle.argtypes=[w.HANDLE]
    kernel.CloseHandle.restype=w.BOOL
    job=kernel.CreateJobObjectW(None,None)
    if not job:
        raise RuntimeError(f"Cannot create LocalPython lifetime job ({c.get_last_error()})")
    info=Ext()
    info.basic.flags=0x2000 # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if not kernel.SetInformationJobObject(job,9,c.byref(info),c.sizeof(info)):
        error=c.get_last_error()
        kernel.CloseHandle(job)
        raise RuntimeError(f"Cannot configure LocalPython lifetime job ({error})")
    if not kernel.AssignProcessToJobObject(job,kernel.GetCurrentProcess()):
        error=c.get_last_error()
        kernel.CloseHandle(job)
        raise RuntimeError(f"Cannot assign host to LocalPython lifetime job ({error})")
    # Deliberately hold the non-inheritable OS handle until process exit; closing
    # it sooner would terminate this host itself as well as its worker children.
