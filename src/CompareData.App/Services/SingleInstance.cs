using System.IO.Pipes;
using System.Text;

namespace CompareData.App.Services;

/// <summary>
/// One running window. Later starts (e.g. from the Explorer menu) hand their request to it over a named pipe,
/// and it opens a new tab.
/// </summary>
public sealed class SingleInstance : IDisposable
{
    static readonly string Id = "CompareData.v1." + Environment.UserName.Replace('\\', '_');
    static string MutexName => @"Local\" + Id;
    static string PipeName => Id + ".pipe";

    readonly Mutex _mutex;
    readonly CancellationTokenSource _cts = new();

    public event Action<string>? MessageReceived;

    SingleInstance(Mutex m) { _mutex = m; _ = Task.Run(Loop); }

    public static SingleInstance? TryAcquire()
    {
        var m = new Mutex(true, MutexName, out bool created);
        if (created) return new SingleInstance(m);
        m.Dispose();
        return null;
    }

    public static bool IsRunning => Mutex.TryOpenExisting(MutexName, out var m) && Dispose(m);
    static bool Dispose(Mutex m) { m.Dispose(); return true; }

    /// <summary>Sends one message to the running window. False when none answers within the timeout.</summary>
    public static bool TrySend(string message, int timeoutMs = 3000)
    {
        if (!IsRunning) return false;
        var until = Environment.TickCount64 + timeoutMs;
        while (Environment.TickCount64 < until)
        {
            try
            {
                using var c = new NamedPipeClientStream(".", PipeName, PipeDirection.Out);
                c.Connect(Math.Max(100, (int)(until - Environment.TickCount64)));
                var bytes = Encoding.UTF8.GetBytes(message);
                c.Write(bytes, 0, bytes.Length);
                c.Flush();
                return true;
            }
            catch (TimeoutException) { return false; }
            catch (IOException) { Thread.Sleep(50); }   // server busy with another client
        }
        return false;
    }

    async Task Loop()
    {
        while (!_cts.IsCancellationRequested)
        {
            try
            {
                using var server = new NamedPipeServerStream(PipeName, PipeDirection.In, NamedPipeServerStream.MaxAllowedServerInstances,
                    PipeTransmissionMode.Byte, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
                await server.WaitForConnectionAsync(_cts.Token);
                using var sr = new StreamReader(server, Encoding.UTF8);
                var msg = await sr.ReadToEndAsync();
                if (!string.IsNullOrWhiteSpace(msg)) MessageReceived?.Invoke(msg);
            }
            catch (OperationCanceledException) { return; }
            catch { await Task.Delay(100); }
        }
    }

    public void Dispose()
    {
        _cts.Cancel();
        try { _mutex.ReleaseMutex(); } catch { }
        _mutex.Dispose();
    }
}
