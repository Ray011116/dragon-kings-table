using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

internal static class WindowsNoNetwork
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct StartupInfo
    {
        public int Size;
        public string Reserved, Desktop, Title;
        public uint X, Y, Width, Height, XChars, YChars, Fill, Flags;
        public ushort Show, ReservedSize;
        public IntPtr ReservedData, Input, Output, Error;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct StartupInfoEx
    {
        public StartupInfo Start;
        public IntPtr Attributes;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SecurityCapabilities
    {
        public IntPtr AppContainerSid, Capabilities;
        public uint CapabilityCount, Reserved;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInfo
    {
        public IntPtr Process, Thread;
        public uint ProcessId, ThreadId;
    }

    [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
    private static extern int CreateAppContainerProfile(string name, string display, string description, IntPtr capabilities, uint count, out IntPtr sid);

    [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
    private static extern int DeleteAppContainerProfile(string name);

    [DllImport("advapi32.dll")]
    private static extern IntPtr FreeSid(IntPtr sid);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr previous, IntPtr returned);

    [DllImport("kernel32.dll")]
    private static extern void DeleteProcThreadAttributeList(IntPtr list);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool CreateProcessW(string application, StringBuilder command, IntPtr processAttributes, IntPtr threadAttributes,
        bool inheritHandles, uint flags, IntPtr environment, string directory, ref StartupInfoEx start, out ProcessInfo process);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GetStdHandle(int kind);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr handle, uint timeout);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr process, out uint exit);

    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);

    private static int Main(string[] args)
    {
        if (args.Length != 1)
        {
            Console.Error.WriteLine("usage: windows-no-network.exe ENGINE_PATH");
            return 2;
        }

        string executable = Path.GetFullPath(args[0]);
        string profile = "DragonKingsTableP0" + Guid.NewGuid().ToString("N");
        IntPtr sid = IntPtr.Zero, attributes = IntPtr.Zero, capsPtr = IntPtr.Zero;
        bool initialized = false;
        ProcessInfo child = new ProcessInfo();
        try
        {
            Marshal.ThrowExceptionForHR(CreateAppContainerProfile(profile, profile, "Temporary offline engine check", IntPtr.Zero, 0, out sid));
            IntPtr size = IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
            attributes = Marshal.AllocHGlobal(size);
            Check(InitializeProcThreadAttributeList(attributes, 1, 0, ref size));
            initialized = true;
            SecurityCapabilities caps = new SecurityCapabilities { AppContainerSid = sid };
            capsPtr = Marshal.AllocHGlobal(Marshal.SizeOf(caps));
            Marshal.StructureToPtr(caps, capsPtr, false);
            Check(UpdateProcThreadAttribute(attributes, 0, (IntPtr)0x00020009, capsPtr,
                (IntPtr)Marshal.SizeOf(caps), IntPtr.Zero, IntPtr.Zero));

            var start = new StartupInfoEx { Attributes = attributes };
            start.Start.Size = Marshal.SizeOf(start);
            start.Start.Flags = 0x100; // STARTF_USESTDHANDLES
            start.Start.Input = GetStdHandle(-10);
            start.Start.Output = GetStdHandle(-11);
            start.Start.Error = GetStdHandle(-12);
            foreach (IntPtr handle in new[] { start.Start.Input, start.Start.Output, start.Start.Error })
                Check(SetHandleInformation(handle, 1, 1));

            Check(CreateProcessW(executable, new StringBuilder("\"" + executable + "\""), IntPtr.Zero, IntPtr.Zero,
                true, 0x08080000, IntPtr.Zero, Path.GetDirectoryName(executable), ref start, out child));
            Check(WaitForSingleObject(child.Process, 0xFFFFFFFF) == 0);
            uint exit;
            Check(GetExitCodeProcess(child.Process, out exit));
            return unchecked((int)exit);
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
        finally
        {
            if (child.Thread != IntPtr.Zero) CloseHandle(child.Thread);
            if (child.Process != IntPtr.Zero) CloseHandle(child.Process);
            if (initialized) DeleteProcThreadAttributeList(attributes);
            if (attributes != IntPtr.Zero) Marshal.FreeHGlobal(attributes);
            if (capsPtr != IntPtr.Zero) Marshal.FreeHGlobal(capsPtr);
            if (sid != IntPtr.Zero) { FreeSid(sid); DeleteAppContainerProfile(profile); }
        }
    }

    private static void Check(bool success, [System.Runtime.CompilerServices.CallerLineNumber] int line = 0)
    {
        if (!success) throw new IOException("Win32 call at line " + line + ": " + Marshal.GetLastWin32Error());
    }
}
