#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <oleauto.h>
#include <winsock2.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

typedef void (WINAPI *FnDotNET)();
typedef unsigned char (WINAPI *FnEnableDevice)(int, unsigned char);
typedef unsigned char (WINAPI *FnConnectTcpip)(int, BSTR*, int, int);
typedef void (WINAPI *FnDisconnect)(int);
typedef unsigned char (WINAPI *FnGetLastError)(int, int*);
typedef unsigned char (WINAPI *FnGetDeviceStatus)(int, int, unsigned int*);
typedef unsigned char (WINAPI *FnGetSerialNumber)(int, BSTR*);
typedef unsigned char (WINAPI *FnReadGeneralLogData)(int, unsigned char);
typedef unsigned char (WINAPI *FnGetGeneralLogData)(int, int*, int*, int*, int*, int*, int*, int*, int*, int*, int*);
typedef unsigned char (WINAPI *FnReadAllGLogData)(int);
typedef unsigned char (WINAPI *FnGetAllGLogData)(int, int*, int*, int*, int*, int*, int*, int*, int*, int*, int*);
typedef unsigned char (WINAPI *FnReadGLogWithPos)(int, int, int);
typedef void (WINAPI *EventCb)(void*, const char*);
typedef unsigned char (WINAPI *FnStartEventCapture)(int, int, int, EventCb, void*);
typedef void (WINAPI *FnStopEventCapture)();
typedef unsigned char (WINAPI *FnGeneralOperationXML)(int, BSTR*);

static std::string escapeJson(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 8);
    for (char c : s) {
        if (c == '\\') out += "\\\\";
        else if (c == '"') out += "\\\"";
        else if (c == '\r') continue;
        else if (c == '\n') out += "\\n";
        else if (c == '\t') out += "\\t";
        else out += c;
    }
    return out;
}

static std::string bstrToUtf8(BSTR b) {
    if (!b) return "";
    int len = SysStringLen(b);
    if (len <= 0) return "";
    int bytes = WideCharToMultiByte(CP_UTF8, 0, b, len, nullptr, 0, nullptr, nullptr);
    if (bytes <= 0) return "";
    std::string res(bytes, '\0');
    WideCharToMultiByte(CP_UTF8, 0, b, len, &res[0], bytes, nullptr, nullptr);
    return res;
}

static BSTR utf8ToBstr(const std::string& s) {
    if (s.empty()) return SysAllocString(L"");
    int wlen = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), (int)s.size(), nullptr, 0);
    std::wstring ws(wlen, L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.c_str(), (int)s.size(), &ws[0], wlen);
    return SysAllocStringLen(ws.c_str(), wlen);
}

static const char* decodeVerification(int mode) {
    int m = mode & 0xFF;
    if (m == 30 || m == 31 || m == 32 || m == 33 || m == 34) return "Face";
    if (m == 3 || m == 53 || m == 103 || m == 153) return "Card";
    if (m == 2 || m == 52 || m == 102 || m == 152) return "Password";
    return "Fingerprint";
}

static const char* decodePunchType(int mode) {
    int m = mode & 0xFF;
    int st = (mode >> 8) & 0xFF;
    if (st == 0 || st == 2 || st == 4 || m == 51 || m == 52 || m == 53) return "IN";
    if (st == 1 || st == 3 || st == 5 || m == 101 || m == 102 || m == 103) return "OUT";
    return "Unknown";
}

static std::string getArg(int argc, char** argv, const char* key, const char* defVal) {
    for (int i = 1; i < argc - 1; ++i) {
        if (_stricmp(argv[i], key) == 0) return argv[i + 1];
    }
    return defVal;
}

static bool hasFlag(int argc, char** argv, const char* flag) {
    for (int i = 1; i < argc; ++i) {
        if (_stricmp(argv[i], flag) == 0) return true;
    }
    return false;
}

static void WINAPI onSdkEvent(void* /*ctx*/, const char* xml) {
    if (!xml) return;
    printf("{\"type\":\"event\",\"xml\":\"%s\"}\n", escapeJson(xml).c_str());
    fflush(stdout);
}

int main(int argc, char** argv) {
    if (argc < 2) {
        printf("{\"ok\":false,\"error\":\"Usage: SbxpcNative.exe <sdk-check|test|logs|event-capture>\"}\n");
        return 1;
    }
    std::string cmd = argv[1];
    std::string ip = getArg(argc, argv, "--ip", "0.0.0.0");
    int port = atoi(getArg(argc, argv, "--port", "5005").c_str());
    int machineNo = atoi(getArg(argc, argv, "--machine", "1").c_str());
    int password = atoi(getArg(argc, argv, "--password", "0").c_str());
    int startPos = atoi(getArg(argc, argv, "--start-pos", "0").c_str());
    int endPos = atoi(getArg(argc, argv, "--end-pos", "0").c_str());
    bool readAll = hasFlag(argc, argv, "--all");

    HMODULE hDll = LoadLibraryA("SBXPCDLL64.dll");
    if (!hDll) {
        DWORD err = GetLastError();
        printf("{\"ok\":false,\"error\":\"Failed to load SBXPCDLL64.dll\",\"winError\":%lu}\n", (unsigned long)err);
        return 2;
    }

    auto pDotNET = (FnDotNET)GetProcAddress(hDll, "_DotNET");
    auto pEnableDevice = (FnEnableDevice)GetProcAddress(hDll, "_EnableDevice");
    auto pConnectTcpip = (FnConnectTcpip)GetProcAddress(hDll, "_ConnectTcpip");
    auto pDisconnect = (FnDisconnect)GetProcAddress(hDll, "_Disconnect");
    auto pGetLastError = (FnGetLastError)GetProcAddress(hDll, "_GetLastError");
    auto pGetDeviceStatus = (FnGetDeviceStatus)GetProcAddress(hDll, "_GetDeviceStatus");
    auto pGetSerialNumber = (FnGetSerialNumber)GetProcAddress(hDll, "_GetSerialNumber");
    auto pReadGeneralLogData = (FnReadGeneralLogData)GetProcAddress(hDll, "_ReadGeneralLogData");
    auto pGetGeneralLogData = (FnGetGeneralLogData)GetProcAddress(hDll, "_GetGeneralLogData");
    auto pReadAllGLogData = (FnReadAllGLogData)GetProcAddress(hDll, "_ReadAllGLogData");
    auto pGetAllGLogData = (FnGetAllGLogData)GetProcAddress(hDll, "_GetAllGLogData");
    auto pReadGLogWithPos = (FnReadGLogWithPos)GetProcAddress(hDll, "_ReadGLogWithPos");
    auto pStartEventCapture = (FnStartEventCapture)GetProcAddress(hDll, "_StartEventCapture");
    auto pStopEventCapture = (FnStopEventCapture)GetProcAddress(hDll, "_StopEventCapture");

    if (pDotNET) pDotNET();

    if (cmd == "sdk-check") {
        printf("{\"ok\":true,\"sdk\":\"SBXPCDLL64\",\"native\":true,\"hasConnect\":%s,\"hasEventCapture\":%s,\"hasReadLogs\":%s}\n",
            pConnectTcpip ? "true" : "false",
            pStartEventCapture ? "true" : "false",
            pReadGeneralLogData ? "true" : "false");
        FreeLibrary(hDll);
        return 0;
    }

    if (cmd == "event-capture") {
        if (!pStartEventCapture) {
            printf("{\"ok\":false,\"error\":\"_StartEventCapture not found in SBXPCDLL64.dll\"}\n");
            FreeLibrary(hDll);
            return 3;
        }
        unsigned long ipLong = 0;
        if (ip != "0.0.0.0" && !ip.empty()) {
            ipLong = inet_addr(ip.c_str());
        }
        unsigned char ok = pStartEventCapture(0, (int)ipLong, port, onSdkEvent, nullptr);
        if (!ok) {
            printf("{\"ok\":false,\"error\":\"StartEventCapture failed on %s:%d\"}\n", escapeJson(ip).c_str(), port);
            FreeLibrary(hDll);
            return 4;
        }
        printf("{\"ok\":true,\"listening\":true,\"ip\":\"%s\",\"port\":%d}\n", escapeJson(ip).c_str(), port);
        fflush(stdout);
        // Pump Windows messages so callback/socket events fire in headless Wine
        MSG msg;
        while (GetMessageA(&msg, nullptr, 0, 0) > 0) {
            TranslateMessage(&msg);
            DispatchMessageA(&msg);
        }
        if (pStopEventCapture) pStopEventCapture();
        FreeLibrary(hDll);
        return 0;
    }

    if (!pConnectTcpip) {
        printf("{\"ok\":false,\"error\":\"_ConnectTcpip not found\"}\n");
        FreeLibrary(hDll);
        return 3;
    }

    BSTR bIp = utf8ToBstr(ip);
    unsigned char connOk = pConnectTcpip(machineNo, &bIp, port, password);
    SysFreeString(bIp);

    if (!connOk) {
        int errCode = 0;
        if (pGetLastError) pGetLastError(machineNo, &errCode);
        printf("{\"ok\":false,\"error\":\"ConnectTcpip failed to %s:%d\",\"errorCode\":%d}\n", escapeJson(ip).c_str(), port, errCode);
        FreeLibrary(hDll);
        return 5;
    }

    if (cmd == "test") {
        unsigned int users = 0, logs = 0, unread = 0;
        if (pGetDeviceStatus) {
            pGetDeviceStatus(machineNo, 2, &users);
            pGetDeviceStatus(machineNo, 6, &logs);
            pGetDeviceStatus(machineNo, 11, &unread);
        }
        std::string sn;
        if (pGetSerialNumber) {
            BSTR bSn = nullptr;
            if (pGetSerialNumber(machineNo, &bSn) && bSn) {
                sn = bstrToUtf8(bSn);
                SysFreeString(bSn);
            }
        }
        printf("{\"ok\":true,\"ip\":\"%s\",\"port\":%d,\"machine\":%d,\"serialNo\":\"%s\",\"users\":%u,\"logs\":%u,\"unreadLogs\":%u}\n",
            escapeJson(ip).c_str(), port, machineNo, escapeJson(sn).c_str(), users, logs, unread);
    } else if (cmd == "logs") {
        if (pEnableDevice) pEnableDevice(machineNo, 0);
        bool readOk = false;
        if (endPos > 0 && pReadGLogWithPos) {
            readOk = pReadGLogWithPos(machineNo, startPos, endPos) > 0;
        } else if (readAll && pReadAllGLogData) {
            readOk = pReadAllGLogData(machineNo) > 0;
        } else if (pReadGeneralLogData) {
            readOk = pReadGeneralLogData(machineNo, 1) > 0;
        }
        printf("{\"ok\":true,\"logs\":[");
        bool first = true;
        if (readOk) {
            int tm = 0, enroll = 0, em = 0, vm = 0, yr = 0, mo = 0, dy = 0, hr = 0, mn = 0, sc = 0;
            auto nextRow = [&]() -> bool {
                if ((readAll || endPos > 0) && pGetAllGLogData)
                    return pGetAllGLogData(machineNo, &tm, &enroll, &em, &vm, &yr, &mo, &dy, &hr, &mn, &sc) > 0;
                if (pGetGeneralLogData)
                    return pGetGeneralLogData(machineNo, &tm, &enroll, &em, &vm, &yr, &mo, &dy, &hr, &mn, &sc) > 0;
                return false;
            };
            while (nextRow()) {
                if (!first) printf(",");
                first = false;
                printf("{\"enrollNumber\":%d,\"verifyMode\":%d,\"verification\":\"%s\",\"punchType\":\"%s\",\"date\":\"%04d-%02d-%02d\",\"time\":\"%02d:%02d:%02d\"}",
                    enroll, vm, decodeVerification(vm), decodePunchType(vm), yr, mo, dy, hr, mn, sc);
            }
        }
        printf("]}\n");
        if (pEnableDevice) pEnableDevice(machineNo, 1);
    }

    if (pDisconnect) pDisconnect(machineNo);
    FreeLibrary(hDll);
    return 0;
}
