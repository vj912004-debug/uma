using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using sbxpc;

namespace UmaBiometricBridge
{
    class Program
    {
        static int Main(string[] args)
        {
            if (args.Length == 0)
            {
                Console.WriteLine("{\"ok\":false,\"error\":\"Missing command. Use: test | logs | users\"}");
                return 1;
            }

            string cmd = args[0].ToLowerInvariant();
            string ip = GetArg(args, "--ip", "192.168.1.201");
            int port = ParseInt(GetArg(args, "--port", "5005"), 5005);
            int machineNo = ParseInt(GetArg(args, "--machine", "1"), 1);
            int password = ParseInt(GetArg(args, "--password", "0"), 0);
            bool readAll = HasFlag(args, "--all");

            try
            {
                SBXPCDLL.DotNET();

                if (cmd == "sdk-check")
                {
                    Console.WriteLine("{\"ok\":true,\"sdk\":\"SBXPC\",\"arch\":\"" + (Environment.Is64BitProcess ? "x64" : "x86") + "\"}");
                    return 0;
                }

                bool connected = SBXPCDLL.ConnectTcpip(machineNo, ip, port, password);
                if (!connected)
                {
                    int errCode = 0;
                    SBXPCDLL.GetLastError(machineNo, out errCode);
                    Console.WriteLine("{\"ok\":false,\"error\":\"Failed to connect to biometric device at " + EscapeJson(ip) + ":" + port + "\",\"errorCode\":" + errCode + "}");
                    return 2;
                }

                try
                {
                    if (cmd == "test")
                    {
                        uint users = 0, logs = 0, unreadLogs = 0;
                        SBXPCDLL.GetDeviceStatus(machineNo, 2, out users);
                        SBXPCDLL.GetDeviceStatus(machineNo, 6, out logs);
                        SBXPCDLL.GetDeviceStatus(machineNo, 11, out unreadLogs);
                        Console.WriteLine("{\"ok\":true,\"ip\":\"" + EscapeJson(ip) + "\",\"port\":" + port + ",\"machine\":" + machineNo + ",\"users\":" + users + ",\"logs\":" + logs + ",\"unreadLogs\":" + unreadLogs + "}");
                        return 0;
                    }
                    else if (cmd == "logs")
                    {
                        SBXPCDLL.EnableDevice(machineNo, 0);
                        try
                        {
                            bool readOk = readAll
                                ? SBXPCDLL.ReadAllGLogData(machineNo)
                                : SBXPCDLL.ReadGeneralLogData(machineNo, 1);

                            var rows = new List<string>();
                            if (readOk)
                            {
                                int tMach, enrollNo, eMach, verifyMode, yr, mo, dy, hr, min, sec;
                                while (readAll
                                    ? SBXPCDLL.GetAllGLogData(machineNo, out tMach, out enrollNo, out eMach, out verifyMode, out yr, out mo, out dy, out hr, out min, out sec)
                                    : SBXPCDLL.GetGeneralLogData(machineNo, out tMach, out enrollNo, out eMach, out verifyMode, out yr, out mo, out dy, out hr, out min, out sec))
                                {
                                    int modeByte = verifyMode & 0xFF;
                                    int statusByte = (verifyMode >> 8) & 0xFF;
                                    string verification = DecodeVerification(modeByte);
                                    string punchType = DecodePunchType(modeByte, statusByte);
                                    string dateStr = string.Format(CultureInfo.InvariantCulture, "{0:D4}-{1:D2}-{2:D2}", yr, mo, dy);
                                    string timeStr = string.Format(CultureInfo.InvariantCulture, "{0:D2}:{1:D2}:{2:D2}", hr, min, sec);

                                    rows.Add(
                                        "{\"enrollNumber\":" + enrollNo +
                                        ",\"verifyMode\":" + verifyMode +
                                        ",\"verification\":\"" + verification + "\"" +
                                        ",\"punchType\":\"" + punchType + "\"" +
                                        ",\"date\":\"" + dateStr + "\"" +
                                        ",\"time\":\"" + timeStr + "\"}"
                                    );
                                }
                            }
                            Console.WriteLine("{\"ok\":true,\"count\":" + rows.Count + ",\"logs\":[" + string.Join(",", rows.ToArray()) + "]}");
                            return 0;
                        }
                        finally
                        {
                            SBXPCDLL.EnableDevice(machineNo, 1);
                        }
                    }
                    else if (cmd == "users")
                    {
                        SBXPCDLL.EnableDevice(machineNo, 0);
                        try
                        {
                            var usersList = new List<string>();
                            var seen = new HashSet<int>();
                            if (SBXPCDLL.ReadAllUserID(machineNo))
                            {
                                int enrollNo, eMach, backupNo, priv, enabled;
                                while (SBXPCDLL.GetAllUserID(machineNo, out enrollNo, out eMach, out backupNo, out priv, out enabled))
                                {
                                    if (!seen.Add(enrollNo)) continue;
                                    string uname = "";
                                    SBXPCDLL.GetUserName1(machineNo, enrollNo, out uname);
                                    usersList.Add(
                                        "{\"enrollNumber\":" + enrollNo +
                                        ",\"name\":\"" + EscapeJson(uname ?? "") + "\"" +
                                        ",\"privilege\":" + priv +
                                        ",\"enabled\":" + (enabled > 0 ? "true" : "false") + "}"
                                    );
                                }
                            }
                            Console.WriteLine("{\"ok\":true,\"count\":" + usersList.Count + ",\"users\":[" + string.Join(",", usersList.ToArray()) + "]}");
                            return 0;
                        }
                        finally
                        {
                            SBXPCDLL.EnableDevice(machineNo, 1);
                        }
                    }
                    else
                    {
                        Console.WriteLine("{\"ok\":false,\"error\":\"Unknown command: " + EscapeJson(cmd) + "\"}");
                        return 1;
                    }
                }
                finally
                {
                    SBXPCDLL.Disconnect(machineNo);
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine("{\"ok\":false,\"error\":\"" + EscapeJson(ex.Message) + "\"}");
                return 3;
            }
        }

        static string DecodeVerification(int mode)
        {
            if (mode == 30 || mode == 31 || mode == 32 || mode == 33 || mode == 34) return "Face";
            if (mode == 3 || mode == 53 || mode == 103 || mode == 153) return "Card";
            if (mode == 2 || mode == 52 || mode == 102 || mode == 152) return "Password";
            return "Fingerprint";
        }

        static string DecodePunchType(int mode, int status)
        {
            if (status == 0 || status == 2 || status == 4 || mode == 51 || mode == 52 || mode == 53) return "IN";
            if (status == 1 || status == 3 || status == 5 || mode == 101 || mode == 102 || mode == 103) return "OUT";
            return "Unknown";
        }

        static string GetArg(string[] args, string key, string fallback)
        {
            for (int i = 0; i < args.Length - 1; i++)
            {
                if (string.Equals(args[i], key, StringComparison.OrdinalIgnoreCase))
                    return args[i + 1];
            }
            return fallback;
        }

        static bool HasFlag(string[] args, string flag)
        {
            foreach (string a in args)
                if (string.Equals(a, flag, StringComparison.OrdinalIgnoreCase)) return true;
            return false;
        }

        static int ParseInt(string val, int fallback)
        {
            int n;
            return int.TryParse(val, out n) ? n : fallback;
        }

        static string EscapeJson(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            return s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "").Replace("\n", " ");
        }
    }
}
