#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <napi.h>
#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>
#include <objbase.h>
#include <tlhelp32.h>
#include <winnetwk.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <cwctype>
#include <limits>
#include <mutex>
#include <string>
#include <unordered_set>
#include <vector>

#ifndef REG_NOTIFY_THREAD_AGNOSTIC
#define REG_NOTIFY_THREAD_AGNOSTIC 0x10000000L
#endif

bool GetWindowHandle(const Napi::Value& value, HWND* handle)
{
    if (value.IsBigInt()) {
        bool lossless = false;
        uint64_t rawHandle = value.As<Napi::BigInt>().Uint64Value(&lossless);
        if (!lossless) {
            return false;
        }
        *handle = reinterpret_cast<HWND>(static_cast<uintptr_t>(rawHandle));
        return true;
    }

    // Retain support for existing callers that pass special HWND values such
    // as HWND_TOPMOST (-1), while preferring BigInt for real window handles.
    if (value.IsNumber()) {
        double rawHandle = value.As<Napi::Number>().DoubleValue();
        if (!std::isfinite(rawHandle) || std::trunc(rawHandle) != rawHandle
            || rawHandle < static_cast<double>(INT64_MIN)
            || rawHandle > static_cast<double>(INT64_MAX)) {
            return false;
        }
        *handle = reinterpret_cast<HWND>(
          static_cast<intptr_t>(static_cast<int64_t>(rawHandle)));
        return true;
    }

    return false;
}

Napi::Boolean SetWindowPosition(const Napi::CallbackInfo& info)
{
    if (info.Length() < 7) {
        return Napi::Boolean::New(info.Env(), false);
    }

    HWND hwnd = NULL;
    HWND hwndAfter = NULL;
    if (!GetWindowHandle(info[0], &hwnd) || !GetWindowHandle(info[1], &hwndAfter)
        || !info[2].IsNumber() || !info[3].IsNumber() || !info[4].IsNumber()
        || !info[5].IsNumber() || !info[6].IsNumber()) {
        return Napi::Boolean::New(info.Env(), false);
    }

    BOOL result = SetWindowPos(hwnd,
                               hwndAfter,
                               info[2].As<Napi::Number>().Int32Value(),
                               info[3].As<Napi::Number>().Int32Value(),
                               info[4].As<Napi::Number>().Int32Value(),
                               info[5].As<Napi::Number>().Int32Value(),
                               info[6].As<Napi::Number>().Uint32Value());
    return Napi::Boolean::New(info.Env(), result != FALSE);
}

Napi::Object RectToObj(Napi::Env env, const RECT& rect)
{
    Napi::Object pos = Napi::Object::New(env);
    pos.Set("top", Napi::Number::New(env, rect.top));
    pos.Set("right", Napi::Number::New(env, rect.right));
    pos.Set("bottom", Napi::Number::New(env, rect.bottom));
    pos.Set("left", Napi::Number::New(env, rect.left));
    pos.Set("width", Napi::Number::New(env, rect.right - rect.left));
    pos.Set("height", Napi::Number::New(env, rect.bottom - rect.top));
    return pos;
}

Napi::Object GetWindowPosition(const Napi::CallbackInfo& info)
{
    HWND hwnd = NULL;
    if (info.Length() < 1 || !GetWindowHandle(info[0], &hwnd)) {
        return Napi::Object::New(info.Env());
    }

    RECT rect = {};
    if (!GetWindowRect(hwnd, &rect)) {
        return Napi::Object::New(info.Env());
    }
    return RectToObj(info.Env(), rect);
}

Napi::Object GetClientPosition(const Napi::CallbackInfo& info)
{
    HWND hwnd = NULL;
    if (info.Length() < 1 || !GetWindowHandle(info[0], &hwnd)) {
        return Napi::Object::New(info.Env());
    }

    RECT rect = {};
    if (!GetClientRect(hwnd, &rect)) {
        return Napi::Object::New(info.Env());
    }
    return RectToObj(info.Env(), rect);
}

Napi::Boolean GetWindowFullscreen(const Napi::CallbackInfo& info)
{
    HWND hwnd = NULL;
    if (info.Length() < 1 || !GetWindowHandle(info[0], &hwnd)) {
        return Napi::Boolean::New(info.Env(), false);
    }

    MONITORINFO monitorInfo = {};
    monitorInfo.cbSize = sizeof(MONITORINFO);
    HMONITOR monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTOPRIMARY);
    if (monitor == NULL || !GetMonitorInfo(monitor, &monitorInfo)) {
        return Napi::Boolean::New(info.Env(), false);
    }

    RECT rect = {};
    if (!GetWindowRect(hwnd, &rect)) {
        return Napi::Boolean::New(info.Env(), false);
    }

    bool fullscreen = rect.left == monitorInfo.rcMonitor.left
        && rect.right == monitorInfo.rcMonitor.right
        && rect.top == monitorInfo.rcMonitor.top
        && rect.bottom == monitorInfo.rcMonitor.bottom;
    return Napi::Boolean::New(info.Env(), fullscreen);
}

Napi::BigInt GetForegroundWin(const Napi::CallbackInfo& info)
{
    HWND result = GetForegroundWindow();
    return Napi::BigInt::New(
      info.Env(), static_cast<uint64_t>(reinterpret_cast<uintptr_t>(result)));
}

Napi::Boolean SetForegroundWin(const Napi::CallbackInfo& info)
{
    HWND hwnd = NULL;
    if (info.Length() < 1 || !GetWindowHandle(info[0], &hwnd)) {
        return Napi::Boolean::New(info.Env(), false);
    }
    return Napi::Boolean::New(info.Env(), SetForegroundWindow(hwnd) != FALSE);
}

Napi::Number GetWinLong(const Napi::CallbackInfo& info)
{
    HWND hwnd = NULL;
    if (info.Length() < 2 || !GetWindowHandle(info[0], &hwnd) || !info[1].IsNumber()) {
        return Napi::Number::New(info.Env(), 0);
    }
    LONG_PTR result = GetWindowLongPtr(hwnd, info[1].As<Napi::Number>().Int32Value());
    return Napi::Number::New(info.Env(), static_cast<double>(result));
}

namespace {

constexpr wchar_t kNotifyIconSettingsPath[] = L"Control Panel\\NotifyIconSettings";
std::mutex g_notifyIconCacheMutex;
std::vector<std::wstring> g_cachedNotifyIconSubKeys;

std::wstring Utf8ToWide(const std::string& input)
{
    if (input.empty()) {
        return std::wstring();
    }
    int needed = MultiByteToWideChar(
      CP_UTF8, 0, input.data(), static_cast<int>(input.size()), nullptr, 0);
    if (needed <= 0) {
        return std::wstring();
    }
    std::wstring wide(static_cast<size_t>(needed), L'\0');
    MultiByteToWideChar(
      CP_UTF8, 0, input.data(), static_cast<int>(input.size()), &wide[0], needed);
    return wide;
}

std::wstring TrimWide(const std::wstring& s)
{
    size_t start = 0;
    while (start < s.size() && std::iswspace(s[start])) {
        ++start;
    }
    size_t end = s.size();
    while (end > start && std::iswspace(s[end - 1])) {
        --end;
    }
    return s.substr(start, end - start);
}

std::wstring ToLowerWide(std::wstring s)
{
    if (!s.empty()) {
        CharLowerBuffW(&s[0], static_cast<DWORD>(s.size()));
    }
    return s;
}

bool TryGetKnownFolderPath(const std::wstring& guidBraceStr, std::wstring* outPath)
{
    GUID folderGuid = {};
    if (FAILED(CLSIDFromString(guidBraceStr.c_str(), &folderGuid))) {
        return false;
    }
    PWSTR knownPath = nullptr;
    HRESULT hr = SHGetKnownFolderPath(folderGuid, 0, nullptr, &knownPath);
    if (FAILED(hr) || knownPath == nullptr) {
        if (knownPath != nullptr) {
            CoTaskMemFree(knownPath);
        }
        return false;
    }
    *outPath = knownPath;
    CoTaskMemFree(knownPath);
    return !outPath->empty();
}

std::wstring NormalizeExecutablePathW(const std::wstring& rawPath)
{
    std::wstring p = TrimWide(rawPath);
    if (p.empty()) {
        return std::wstring();
    }

    // Expand Known Folder GUID prefix used by Windows NotifyIconSettings
    // (e.g. "{6D809377-6EF0-444B-8674-C32931083F5C}\App\foo.exe").
    if (p.front() == L'{') {
        size_t closeIdx = p.find(L'}');
        if (closeIdx != std::wstring::npos && closeIdx > 1) {
            std::wstring guidToken = p.substr(0, closeIdx + 1);
            std::wstring knownFolder;
            if (TryGetKnownFolderPath(guidToken, &knownFolder)) {
                std::wstring tail = p.substr(closeIdx + 1);
                while (!tail.empty() && (tail.front() == L'\\' || tail.front() == L'/')) {
                    tail.erase(tail.begin());
                }
                while (!knownFolder.empty()
                       && (knownFolder.back() == L'\\' || knownFolder.back() == L'/')) {
                    knownFolder.pop_back();
                }
                p = tail.empty() ? knownFolder : (knownFolder + L"\\" + tail);
            }
        }
    }

    std::replace(p.begin(), p.end(), L'/', L'\\');

    std::wstring lowerPrefix = ToLowerWide(p.substr(0, std::min<size_t>(8, p.size())));
    if (lowerPrefix.rfind(L"\\\\?\\unc\\", 0) == 0) {
        p = L"\\\\" + p.substr(8);
    } else if (p.rfind(L"\\\\?\\", 0) == 0 || p.rfind(L"\\??\\", 0) == 0) {
        p = p.substr(4);
    }

    return ToLowerWide(p);
}

std::wstring GetSelfExecutablePathW()
{
    DWORD capacity = 512;
    for (int attempt = 0; attempt < 5; ++attempt) {
        std::wstring buf(capacity, L'\0');
        DWORD len = GetModuleFileNameW(nullptr, &buf[0], capacity);
        if (len == 0) {
            return std::wstring();
        }
        if (len < capacity - 1) {
            buf.resize(len);
            return buf;
        }
        capacity *= 2;
    }
    return std::wstring();
}

std::wstring TryResolveMappedDriveToUncW(const std::wstring& fullPath)
{
    if (fullPath.size() < 2 || fullPath[1] != L':' || !std::iswalpha(fullPath[0])) {
        return std::wstring();
    }
    std::wstring drive = fullPath.substr(0, 2);
    DWORD capacity = 512;
    std::wstring remoteBuf(capacity, L'\0');
    DWORD res = WNetGetConnectionW(drive.c_str(), &remoteBuf[0], &capacity);
    if (res == ERROR_MORE_DATA && capacity > 0 && capacity < 32768) {
        remoteBuf.assign(capacity, L'\0');
        res = WNetGetConnectionW(drive.c_str(), &remoteBuf[0], &capacity);
    }
    if (res != NO_ERROR) {
        return std::wstring();
    }
    size_t nulPos = remoteBuf.find(L'\0');
    if (nulPos != std::wstring::npos) {
        remoteBuf.resize(nulPos);
    }
    while (!remoteBuf.empty() && remoteBuf.back() == L'\\') {
        remoteBuf.pop_back();
    }
    if (remoteBuf.empty()) {
        return std::wstring();
    }
    std::wstring remainder = fullPath.substr(2);
    while (!remainder.empty() && remainder.front() == L'\\') {
        remainder.erase(remainder.begin());
    }
    return remainder.empty() ? remoteBuf : (remoteBuf + L"\\" + remainder);
}

std::unordered_set<std::wstring> BuildSelfPathCandidatesW(const std::wstring& processPath)
{
    std::unordered_set<std::wstring> candidates;
    std::wstring direct = NormalizeExecutablePathW(processPath);
    if (!direct.empty()) {
        candidates.insert(direct);
    }

    DWORD needed = GetFullPathNameW(processPath.c_str(), 0, nullptr, nullptr);
    if (needed > 0) {
        std::wstring full(needed, L'\0');
        DWORD written = GetFullPathNameW(processPath.c_str(), needed, &full[0], nullptr);
        if (written > 0 && written < needed) {
            full.resize(written);
            std::wstring normFull = NormalizeExecutablePathW(full);
            if (!normFull.empty()) {
                candidates.insert(normFull);
            }
            std::wstring unc = TryResolveMappedDriveToUncW(full);
            if (!unc.empty()) {
                std::wstring normUnc = NormalizeExecutablePathW(unc);
                if (!normUnc.empty()) {
                    candidates.insert(normUnc);
                }
            }
        }
    }
    return candidates;
}

bool ReadRegStringValue(HKEY key, const wchar_t* valueName, std::wstring* out)
{
    DWORD type = 0;
    DWORD byteLen = 0;
    LONG res = RegQueryValueExW(key, valueName, nullptr, &type, nullptr, &byteLen);
    if (res != ERROR_SUCCESS || (type != REG_SZ && type != REG_EXPAND_SZ) || byteLen < sizeof(wchar_t)) {
        return false;
    }
    std::wstring buf(byteLen / sizeof(wchar_t), L'\0');
    res = RegQueryValueExW(
      key, valueName, nullptr, &type, reinterpret_cast<LPBYTE>(&buf[0]), &byteLen);
    if (res != ERROR_SUCCESS) {
        return false;
    }
    size_t nulPos = buf.find(L'\0');
    if (nulPos != std::wstring::npos) {
        buf.resize(nulPos);
    }
    *out = std::move(buf);
    return !out->empty();
}

bool IconSnapshotEquals(HKEY key, const uint8_t* data, size_t len)
{
    DWORD type = 0;
    DWORD byteLen = 0;
    LONG res = RegQueryValueExW(key, L"IconSnapshot", nullptr, &type, nullptr, &byteLen);
    if (res != ERROR_SUCCESS || type != REG_BINARY || byteLen != len) {
        return false;
    }
    if (len == 0) {
        return true;
    }
    std::vector<uint8_t> existing(len);
    res = RegQueryValueExW(key, L"IconSnapshot", nullptr, &type, existing.data(), &byteLen);
    if (res != ERROR_SUCCESS || byteLen != len) {
        return false;
    }
    return std::memcmp(existing.data(), data, len) == 0;
}

bool WriteIconSnapshotValue(const std::wstring& subKeyName, const uint8_t* data, size_t len)
{
    std::wstring fullSubKey = std::wstring(kNotifyIconSettingsPath) + L"\\" + subKeyName;
    HKEY writeKey = nullptr;
    if (RegOpenKeyExW(HKEY_CURRENT_USER, fullSubKey.c_str(), 0, KEY_SET_VALUE, &writeKey)
        != ERROR_SUCCESS) {
        return false;
    }
    LONG res = RegSetValueExW(
      writeKey, L"IconSnapshot", 0, REG_BINARY, data, static_cast<DWORD>(len));
    RegCloseKey(writeKey);
    return res == ERROR_SUCCESS;
}

std::string DetectRestrictedTrayHostName()
{
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == nullptr || snap == INVALID_HANDLE_VALUE) {
        return std::string();
    }

    PROCESSENTRY32W entry = {};
    entry.dwSize = sizeof(PROCESSENTRY32W);
    std::string detected;
    if (Process32FirstW(snap, &entry)) {
        do {
            if (_wcsicmp(entry.szExeFile, L"muelle.exe") == 0) {
                detected = "Muelle";
                break;
            }
            if (_wcsicmp(entry.szExeFile, L"mydockfinder.exe") == 0
                || _wcsicmp(entry.szExeFile, L"dock_64.exe") == 0) {
                detected = "MyDockFinder";
                break;
            }
        } while (Process32NextW(snap, &entry));
    }
    CloseHandle(snap);
    return detected;
}

} // namespace

Napi::Object GetTaskbarEnvironment(const Napi::CallbackInfo& info)
{
    Napi::Env env = info.Env();
    Napi::Object result = Napi::Object::New(env);

    HWND trayHwnd = FindWindowW(L"Shell_TrayWnd", nullptr);
    bool isNativeVisible = (trayHwnd != nullptr && IsWindowVisible(trayHwnd) != FALSE);
    result.Set("nativeTaskbarVisible", Napi::Boolean::New(env, isNativeVisible));

    APPBARDATA abd = {};
    abd.cbSize = sizeof(APPBARDATA);
    abd.hWnd = trayHwnd;
    if (SHAppBarMessage(ABM_GETTASKBARPOS, &abd) != 0) {
        const char* edgeStr = "BOTTOM";
        switch (abd.uEdge) {
            case ABE_LEFT: edgeStr = "LEFT"; break;
            case ABE_TOP: edgeStr = "TOP"; break;
            case ABE_RIGHT: edgeStr = "RIGHT"; break;
            default: edgeStr = "BOTTOM"; break;
        }
        result.Set("nativeEdge", Napi::String::New(env, edgeStr));
        if (abd.rc.right > abd.rc.left && abd.rc.bottom > abd.rc.top) {
            result.Set("nativeRect", RectToObj(env, abd.rc));
        } else {
            result.Set("nativeRect", env.Null());
        }
    } else {
        result.Set("nativeEdge", env.Null());
        result.Set("nativeRect", env.Null());
    }

    std::string hostName = DetectRestrictedTrayHostName();
    if (!hostName.empty()) {
        result.Set("detectedHostName", Napi::String::New(env, hostName));
        result.Set("isRestrictedTrayHost", Napi::Boolean::New(env, true));
    } else {
        result.Set("detectedHostName", env.Null());
        result.Set("isRestrictedTrayHost", Napi::Boolean::New(env, false));
    }

    return result;
}

Napi::Number SyncOwnNotifyIconSnapshot(const Napi::CallbackInfo& info)
{
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsBuffer()) {
        return Napi::Number::New(env, 0);
    }

    Napi::Buffer<uint8_t> buf = info[0].As<Napi::Buffer<uint8_t>>();
    const uint8_t* data = buf.Data();
    const size_t len = buf.Length();
    if (data == nullptr || len < 8 || len > (1024 * 1024)) {
        return Napi::Number::New(env, 0);
    }

    bool hasOverride = false;
    std::string overridePathUtf8;
    bool forceWrite = false;
    if (info.Length() >= 2) {
        if (info[1].IsBoolean()) {
            forceWrite = info[1].As<Napi::Boolean>().Value();
        } else if (info[1].IsString()) {
            overridePathUtf8 = info[1].As<Napi::String>().Utf8Value();
            hasOverride = !overridePathUtf8.empty();
        }
    }
    if (info.Length() >= 3 && info[2].IsBoolean()) {
        forceWrite = info[2].As<Napi::Boolean>().Value();
    }
    bool useCache = !hasOverride;

    if (useCache) {
        std::vector<std::wstring> cached;
        {
            std::lock_guard<std::mutex> lock(g_notifyIconCacheMutex);
            cached = g_cachedNotifyIconSubKeys;
        }
        if (!cached.empty()) {
            bool cacheStillValid = false;
            int fastUpdated = 0;
            for (const auto& subKeyName : cached) {
                std::wstring fullSubKey = std::wstring(kNotifyIconSettingsPath) + L"\\" + subKeyName;
                HKEY readKey = nullptr;
                if (RegOpenKeyExW(HKEY_CURRENT_USER, fullSubKey.c_str(), 0, KEY_QUERY_VALUE, &readKey)
                    != ERROR_SUCCESS) {
                    continue;
                }
                cacheStillValid = true;
                bool same = !forceWrite && IconSnapshotEquals(readKey, data, len);
                RegCloseKey(readKey);
                if (!same && WriteIconSnapshotValue(subKeyName, data, len)) {
                    ++fastUpdated;
                }
            }
            if (cacheStillValid) {
                return Napi::Number::New(env, fastUpdated);
            }
        }
    }

    std::wstring selfPath = hasOverride
      ? Utf8ToWide(overridePathUtf8)
      : GetSelfExecutablePathW();
    if (selfPath.empty()) {
        return Napi::Number::New(env, 0);
    }

    auto candidates = BuildSelfPathCandidatesW(selfPath);
    if (candidates.empty()) {
        return Napi::Number::New(env, 0);
    }

    HKEY rootKey = nullptr;
    if (RegOpenKeyExW(HKEY_CURRENT_USER,
                      kNotifyIconSettingsPath,
                      0,
                      KEY_ENUMERATE_SUB_KEYS | KEY_QUERY_VALUE,
                      &rootKey)
        != ERROR_SUCCESS) {
        return Napi::Number::New(env, 0);
    }

    std::vector<std::wstring> discovered;
    int updated = 0;
    wchar_t subKeyBuf[256];
    for (DWORD idx = 0;; ++idx) {
        DWORD nameLen = static_cast<DWORD>(sizeof(subKeyBuf) / sizeof(subKeyBuf[0]));
        LONG enumRes = RegEnumKeyExW(
          rootKey, idx, subKeyBuf, &nameLen, nullptr, nullptr, nullptr, nullptr);
        if (enumRes == ERROR_NO_MORE_ITEMS) {
            break;
        }
        if (enumRes != ERROR_SUCCESS) {
            continue;
        }

        std::wstring subKeyName(subKeyBuf, nameLen);
        HKEY readKey = nullptr;
        if (RegOpenKeyExW(rootKey, subKeyName.c_str(), 0, KEY_QUERY_VALUE, &readKey)
            != ERROR_SUCCESS) {
            continue;
        }

        std::wstring rawExe;
        bool hasExe = ReadRegStringValue(readKey, L"ExecutablePath", &rawExe);
        bool sameSnapshot = false;
        bool matchesSelf = false;
        if (hasExe) {
            std::wstring normalizedExe = NormalizeExecutablePathW(rawExe);
            if (!normalizedExe.empty() && candidates.find(normalizedExe) != candidates.end()) {
                matchesSelf = true;
                sameSnapshot = !forceWrite && IconSnapshotEquals(readKey, data, len);
            }
        }
        RegCloseKey(readKey);

        if (!matchesSelf) {
            continue;
        }
        discovered.push_back(subKeyName);
        if (!sameSnapshot && WriteIconSnapshotValue(subKeyName, data, len)) {
            ++updated;
        }
    }
    RegCloseKey(rootKey);

    if (useCache && !discovered.empty()) {
        std::lock_guard<std::mutex> lock(g_notifyIconCacheMutex);
        g_cachedNotifyIconSubKeys = std::move(discovered);
    }

    return Napi::Number::New(env, updated);
}

namespace {

constexpr wchar_t kPersonalizePath[] =
  L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize";

struct PersonalizePayload {
    int systemUsesLightTheme;
    int appsUseLightTheme;
};

struct PersonalizeWatchState {
    HKEY key = nullptr;
    HANDLE event = nullptr;
    HANDLE waitHandle = nullptr;
    Napi::ThreadSafeFunction tsfn;
    std::atomic<bool> stopping{ false };
    std::mutex callbackMutex;
};

std::mutex g_personalizeWatchMutex;
PersonalizeWatchState* g_personalizeWatch = nullptr;

int ReadRegDwordOrDefault(HKEY key, const wchar_t* valueName, int defaultValue)
{
    DWORD type = 0;
    DWORD value = 0;
    DWORD byteLen = sizeof(DWORD);
    LONG res = RegQueryValueExW(
      key, valueName, nullptr, &type, reinterpret_cast<LPBYTE>(&value), &byteLen);
    if (res == ERROR_SUCCESS && type == REG_DWORD && byteLen == sizeof(DWORD)) {
        return static_cast<int>(value);
    }
    return defaultValue;
}

VOID CALLBACK OnPersonalizeRegistryChanged(PVOID lpParameter, BOOLEAN /*timerOrWaitFired*/)
{
    auto* state = static_cast<PersonalizeWatchState*>(lpParameter);
    if (state == nullptr || state->stopping.load(std::memory_order_acquire)) {
        return;
    }

    std::lock_guard<std::mutex> lock(state->callbackMutex);
    if (state->stopping.load(std::memory_order_acquire)) {
        return;
    }

    // Re-arm BEFORE reading so rapid back-to-back theme toggles never lose an edge.
    RegNotifyChangeKeyValue(state->key,
                            FALSE,
                            REG_NOTIFY_CHANGE_LAST_SET | REG_NOTIFY_THREAD_AGNOSTIC,
                            state->event,
                            TRUE);

    auto* payload = new PersonalizePayload();
    payload->systemUsesLightTheme = ReadRegDwordOrDefault(state->key, L"SystemUsesLightTheme", -1);
    payload->appsUseLightTheme = ReadRegDwordOrDefault(state->key, L"AppsUseLightTheme", -1);

    napi_status status = state->tsfn.NonBlockingCall(
      payload, [](Napi::Env env, Napi::Function jsCallback, PersonalizePayload* data) {
          Napi::Object obj = Napi::Object::New(env);
          if (data->systemUsesLightTheme >= 0) {
              obj.Set("SystemUsesLightTheme", Napi::Number::New(env, data->systemUsesLightTheme));
          }
          if (data->appsUseLightTheme >= 0) {
              obj.Set("AppsUseLightTheme", Napi::Number::New(env, data->appsUseLightTheme));
          }
          delete data;
          jsCallback.Call({ obj });
      });
    if (status != napi_ok) {
        delete payload;
    }
}

void StopPersonalizeWatcherLocked()
{
    PersonalizeWatchState* state = g_personalizeWatch;
    g_personalizeWatch = nullptr;
    if (state == nullptr) {
        return;
    }

    state->stopping.store(true, std::memory_order_release);
    if (state->waitHandle != nullptr) {
        UnregisterWaitEx(state->waitHandle, INVALID_HANDLE_VALUE);
        state->waitHandle = nullptr;
    }
    if (state->event != nullptr) {
        CloseHandle(state->event);
        state->event = nullptr;
    }
    if (state->key != nullptr) {
        RegCloseKey(state->key);
        state->key = nullptr;
    }
    state->tsfn.Release();
    delete state;
}

} // namespace

Napi::Boolean WatchPersonalizeTheme(const Napi::CallbackInfo& info)
{
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsFunction()) {
        return Napi::Boolean::New(env, false);
    }

    std::lock_guard<std::mutex> lock(g_personalizeWatchMutex);
    StopPersonalizeWatcherLocked();

    HKEY key = nullptr;
    if (RegOpenKeyExW(
          HKEY_CURRENT_USER, kPersonalizePath, 0, KEY_NOTIFY | KEY_QUERY_VALUE, &key)
        != ERROR_SUCCESS) {
        return Napi::Boolean::New(env, false);
    }

    HANDLE event = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    if (event == nullptr) {
        RegCloseKey(key);
        return Napi::Boolean::New(env, false);
    }

    if (RegNotifyChangeKeyValue(key,
                                FALSE,
                                REG_NOTIFY_CHANGE_LAST_SET | REG_NOTIFY_THREAD_AGNOSTIC,
                                event,
                                TRUE)
        != ERROR_SUCCESS) {
        CloseHandle(event);
        RegCloseKey(key);
        return Napi::Boolean::New(env, false);
    }

    auto* state = new PersonalizeWatchState();
    state->key = key;
    state->event = event;
    state->tsfn = Napi::ThreadSafeFunction::New(
      env, info[0].As<Napi::Function>(), "PersonalizeThemeWatcher", 0, 1);

    if (!RegisterWaitForSingleObject(&state->waitHandle,
                                     event,
                                     OnPersonalizeRegistryChanged,
                                     state,
                                     INFINITE,
                                     WT_EXECUTEDEFAULT)) {
        state->tsfn.Release();
        CloseHandle(event);
        RegCloseKey(key);
        delete state;
        return Napi::Boolean::New(env, false);
    }

    g_personalizeWatch = state;
    return Napi::Boolean::New(env, true);
}

Napi::Boolean UnwatchPersonalizeTheme(const Napi::CallbackInfo& info)
{
    std::lock_guard<std::mutex> lock(g_personalizeWatchMutex);
    StopPersonalizeWatcherLocked();
    return Napi::Boolean::New(info.Env(), true);
}

namespace {

bool MatchesDisplayQueryW(const std::wstring& queryLower,
                          const std::wstring& adapterLower,
                          const std::wstring& monitorIdLower)
{
    if (queryLower.empty()) {
        return false;
    }
    if (queryLower == adapterLower) {
        return true;
    }
    if (!monitorIdLower.empty()) {
        if (monitorIdLower == queryLower) {
            return true;
        }
        if (monitorIdLower.rfind(queryLower, 0) == 0) {
            if (monitorIdLower.size() == queryLower.size()
                || monitorIdLower[queryLower.size()] == L'#'
                || monitorIdLower[queryLower.size()] == L'\\') {
                return true;
            }
        }
        // Also support matching by display instance token (e.g. "5&871a489&0&uid4353")
        if (queryLower.find(L'#') == std::wstring::npos
            && queryLower.find(L'\\') == std::wstring::npos
            && monitorIdLower.find(L"#" + queryLower + L"#") != std::wstring::npos) {
            return true;
        }
    }
    return false;
}

bool ResolveDisplayAdapterNameW(const std::wstring& query, std::wstring* outAdapterName)
{
    if (query.empty() || outAdapterName == nullptr) {
        return false;
    }
    const std::wstring queryLower = ToLowerWide(TrimWide(query));
    if (queryLower.empty()) {
        return false;
    }

    DISPLAY_DEVICEW adapter = {};
    adapter.cb = sizeof(DISPLAY_DEVICEW);
    for (DWORD i = 0; EnumDisplayDevicesW(nullptr, i, &adapter, 0); ++i) {
        if ((adapter.StateFlags & DISPLAY_DEVICE_ATTACHED_TO_DESKTOP) == 0) {
            adapter = {};
            adapter.cb = sizeof(DISPLAY_DEVICEW);
            continue;
        }

        std::wstring adapterName(adapter.DeviceName);
        std::wstring adapterLower = ToLowerWide(adapterName);
        if (queryLower == adapterLower) {
            *outAdapterName = adapterName;
            return true;
        }

        DISPLAY_DEVICEW monitorDev = {};
        monitorDev.cb = sizeof(DISPLAY_DEVICEW);
        for (DWORD j = 0;
             EnumDisplayDevicesW(adapter.DeviceName, j, &monitorDev, EDD_GET_DEVICE_INTERFACE_NAME);
             ++j) {
            std::wstring monitorIdLower = ToLowerWide(std::wstring(monitorDev.DeviceID));
            if (MatchesDisplayQueryW(queryLower, adapterLower, monitorIdLower)) {
                *outAdapterName = adapterName;
                return true;
            }
            monitorDev = {};
            monitorDev.cb = sizeof(DISPLAY_DEVICEW);
        }

        adapter = {};
        adapter.cb = sizeof(DISPLAY_DEVICEW);
    }

    return false;
}

std::string WideToUtf8(const std::wstring& wide)
{
    if (wide.empty()) {
        return std::string();
    }
    int needed = WideCharToMultiByte(
      CP_UTF8, 0, wide.data(), static_cast<int>(wide.size()), nullptr, 0, nullptr, nullptr);
    if (needed <= 0) {
        return std::string();
    }
    std::string out(static_cast<size_t>(needed), '\0');
    WideCharToMultiByte(
      CP_UTF8, 0, wide.data(), static_cast<int>(wide.size()), &out[0], needed, nullptr, nullptr);
    return out;
}

} // namespace

Napi::Value GetDisplayOrientation(const Napi::CallbackInfo& info)
{
    Napi::Env env = info.Env();
    if (info.Length() < 1 || !info[0].IsString()) {
        return env.Null();
    }

    std::wstring query = Utf8ToWide(info[0].As<Napi::String>().Utf8Value());
    std::wstring adapterName;
    if (!ResolveDisplayAdapterNameW(query, &adapterName)) {
        return env.Null();
    }

    DEVMODEW dm = {};
    dm.dmSize = sizeof(DEVMODEW);
    if (!EnumDisplaySettingsExW(adapterName.c_str(), ENUM_CURRENT_SETTINGS, &dm, 0)) {
        return env.Null();
    }

    Napi::Object result = Napi::Object::New(env);
    result.Set("deviceName", Napi::String::New(env, WideToUtf8(adapterName)));
    result.Set("orientation", Napi::Number::New(env, static_cast<uint32_t>(dm.dmDisplayOrientation)));
    result.Set("width", Napi::Number::New(env, static_cast<uint32_t>(dm.dmPelsWidth)));
    result.Set("height", Napi::Number::New(env, static_cast<uint32_t>(dm.dmPelsHeight)));
    result.Set("frequency", Napi::Number::New(env, static_cast<uint32_t>(dm.dmDisplayFrequency)));
    result.Set("bitsPerPel", Napi::Number::New(env, static_cast<uint32_t>(dm.dmBitsPerPel)));
    return result;
}

Napi::Object SetDisplayOrientation(const Napi::CallbackInfo& info)
{
    Napi::Env env = info.Env();
    Napi::Object result = Napi::Object::New(env);
    result.Set("ok", Napi::Boolean::New(env, false));

    if (info.Length() < 2 || !info[0].IsString() || !info[1].IsNumber()) {
        result.Set("stage", Napi::String::New(env, "args"));
        result.Set("code", Napi::Number::New(env, static_cast<int32_t>(DISP_CHANGE_BADPARAM)));
        return result;
    }

    const double rawOrientation = info[1].As<Napi::Number>().DoubleValue();
    if (!std::isfinite(rawOrientation) || std::trunc(rawOrientation) != rawOrientation
        || rawOrientation < DMDO_DEFAULT || rawOrientation > DMDO_270) {
        result.Set("stage", Napi::String::New(env, "args"));
        result.Set("code", Napi::Number::New(env, static_cast<int32_t>(DISP_CHANGE_BADPARAM)));
        return result;
    }
    const DWORD targetOrientation = static_cast<DWORD>(rawOrientation);

    std::wstring query = Utf8ToWide(info[0].As<Napi::String>().Utf8Value());
    std::wstring adapterName;
    if (!ResolveDisplayAdapterNameW(query, &adapterName)) {
        result.Set("stage", Napi::String::New(env, "resolve"));
        result.Set("code", Napi::Number::New(env, static_cast<int32_t>(DISP_CHANGE_BADMODE)));
        return result;
    }

    DEVMODEW dm = {};
    dm.dmSize = sizeof(DEVMODEW);
    if (!EnumDisplaySettingsExW(adapterName.c_str(), ENUM_CURRENT_SETTINGS, &dm, 0)) {
        result.Set("stage", Napi::String::New(env, "query"));
        result.Set("code", Napi::Number::New(env, static_cast<int32_t>(DISP_CHANGE_FAILED)));
        return result;
    }

    const DWORD previousOrientation = dm.dmDisplayOrientation;
    result.Set("deviceName", Napi::String::New(env, WideToUtf8(adapterName)));
    result.Set("previousOrientation", Napi::Number::New(env, static_cast<uint32_t>(previousOrientation)));

    if (previousOrientation == targetOrientation) {
        result.Set("ok", Napi::Boolean::New(env, true));
        result.Set("unchanged", Napi::Boolean::New(env, true));
        result.Set("stage", Napi::String::New(env, "noop"));
        result.Set("code", Napi::Number::New(env, static_cast<int32_t>(DISP_CHANGE_SUCCESSFUL)));
        result.Set("orientation", Napi::Number::New(env, static_cast<uint32_t>(targetOrientation)));
        result.Set("width", Napi::Number::New(env, static_cast<uint32_t>(dm.dmPelsWidth)));
        result.Set("height", Napi::Number::New(env, static_cast<uint32_t>(dm.dmPelsHeight)));
        result.Set("frequency", Napi::Number::New(env, static_cast<uint32_t>(dm.dmDisplayFrequency)));
        return result;
    }

    // Swap width and height when crossing landscape <-> portrait parity.
    if ((previousOrientation % 2) != (targetOrientation % 2)) {
        const DWORD temp = dm.dmPelsWidth;
        dm.dmPelsWidth = dm.dmPelsHeight;
        dm.dmPelsHeight = temp;
    }
    dm.dmDisplayOrientation = targetOrientation;
    dm.dmFields = DM_DISPLAYORIENTATION | DM_PELSWIDTH | DM_PELSHEIGHT;
    if (dm.dmDisplayFrequency > 0) {
        dm.dmFields |= DM_DISPLAYFREQUENCY;
    }
    if (dm.dmBitsPerPel > 0) {
        dm.dmFields |= DM_BITSPERPEL;
    }

    const LONG testCode = ChangeDisplaySettingsExW(
      adapterName.c_str(), &dm, nullptr, CDS_TEST, nullptr);
    if (testCode != DISP_CHANGE_SUCCESSFUL) {
        result.Set("stage", Napi::String::New(env, "test"));
        result.Set("code", Napi::Number::New(env, static_cast<int32_t>(testCode)));
        return result;
    }

    const LONG applyCode = ChangeDisplaySettingsExW(
      adapterName.c_str(), &dm, nullptr, CDS_UPDATEREGISTRY, nullptr);
    result.Set("ok", Napi::Boolean::New(env, applyCode == DISP_CHANGE_SUCCESSFUL));
    result.Set("unchanged", Napi::Boolean::New(env, false));
    result.Set("stage", Napi::String::New(env, "apply"));
    result.Set("code", Napi::Number::New(env, static_cast<int32_t>(applyCode)));
    result.Set("orientation", Napi::Number::New(env, static_cast<uint32_t>(targetOrientation)));
    result.Set("width", Napi::Number::New(env, static_cast<uint32_t>(dm.dmPelsWidth)));
    result.Set("height", Napi::Number::New(env, static_cast<uint32_t>(dm.dmPelsHeight)));
    result.Set("frequency", Napi::Number::New(env, static_cast<uint32_t>(dm.dmDisplayFrequency)));
    return result;
}

Napi::Object Init(Napi::Env env, Napi::Object exports)
{
    exports.Set("setWindowPos", Napi::Function::New(env, SetWindowPosition));
    exports.Set("getWindowPos", Napi::Function::New(env, GetWindowPosition));
    exports.Set("getClientPos", Napi::Function::New(env, GetClientPosition));
    exports.Set("getForegroundWindow", Napi::Function::New(env, GetForegroundWin));
    exports.Set("setForegroundWindow", Napi::Function::New(env, SetForegroundWin));
    exports.Set("getWindowLong", Napi::Function::New(env, GetWinLong));
    exports.Set("getWindowFullscreen", Napi::Function::New(env, GetWindowFullscreen));
    exports.Set("getTaskbarEnvironment", Napi::Function::New(env, GetTaskbarEnvironment));
    exports.Set("syncOwnNotifyIconSnapshot", Napi::Function::New(env, SyncOwnNotifyIconSnapshot));
    exports.Set("watchPersonalizeTheme", Napi::Function::New(env, WatchPersonalizeTheme));
    exports.Set("unwatchPersonalizeTheme", Napi::Function::New(env, UnwatchPersonalizeTheme));
    exports.Set("getDisplayOrientation", Napi::Function::New(env, GetDisplayOrientation));
    exports.Set("setDisplayOrientation", Napi::Function::New(env, SetDisplayOrientation));
    return exports;
}

NODE_API_MODULE(NODE_GYP_MODULE_NAME, Init)
