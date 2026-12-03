# Runs one program inside a Windows job object, so that the whole process tree ends with this
# launcher: Stop, Quit, Ctrl+C and a crash of the app all end every curl the scan started.
# Git Bash starts its children in a way "taskkill /T" cannot follow; a job object can.
#
# The program and its arguments come in the environment variable FC_JOB_SPEC (JSON: file, arguments),
# set by app/runner.mjs. The program inherits this launcher's standard handles, so its output goes
# straight to the app. Exit code 97 = the job could not be set up; nothing was started.
$ErrorActionPreference = 'Stop'
try {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class FcJob {
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr attrs, string name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int infoClass, IntPtr info, uint length);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [StructLayout(LayoutKind.Sequential)] struct Basic {
        public long PerProcessUserTimeLimit; public long PerJobUserTimeLimit; public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize; public UIntPtr MaximumWorkingSetSize; public uint ActiveProcessLimit;
        public UIntPtr Affinity; public uint PriorityClass; public uint SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)] struct IoCounters { public ulong a, b, c, d, e, f; }
    [StructLayout(LayoutKind.Sequential)] struct Extended {
        public Basic BasicLimitInformation; public IoCounters IoInfo; public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit; public UIntPtr PeakProcessMemoryUsed; public UIntPtr PeakJobMemoryUsed;
    }
    // Puts this process into a new job that kills every member when its last handle closes.
    // The handle is never closed on purpose: it closes when this process ends.
    public static bool Enter() {
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) return false;
        Extended e = new Extended();
        e.BasicLimitInformation.LimitFlags = 0x2000;   // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        int len = Marshal.SizeOf(typeof(Extended));
        IntPtr p = Marshal.AllocHGlobal(len);
        Marshal.StructureToPtr(e, p, false);
        bool ok = SetInformationJobObject(job, 9, p, (uint)len) && AssignProcessToJobObject(job, GetCurrentProcess());
        Marshal.FreeHGlobal(p);
        return ok;
    }
}
'@
    if (-not [FcJob]::Enter()) { exit 97 }
    $spec = $env:FC_JOB_SPEC | ConvertFrom-Json
} catch { exit 97 }
$env:FC_JOB_SPEC = $null
$psi = New-Object Diagnostics.ProcessStartInfo
$psi.FileName = [string]$spec.file
$psi.Arguments = [string]$spec.arguments
$psi.UseShellExecute = $false
try { $p = [Diagnostics.Process]::Start($psi) } catch { exit 97 }
$p.WaitForExit()
exit $p.ExitCode
