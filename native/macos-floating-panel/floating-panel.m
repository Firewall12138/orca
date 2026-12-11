#import <AppKit/AppKit.h>
#include <node_api.h>
#include <string.h>
#include <unistd.h>

static napi_threadsafe_function workspaceCallback;
static id wsActivateObserver;
static id wsSpaceObserver;
static id appResignObserver;
static id appBecomeObserver;

static char eventOrcaActive[] = "orca-active";
static char eventOtherActive[] = "other-active";
static char eventSpaceChanged[] = "space-changed";

static NSWindow *windowFromHandleArg(napi_env env, napi_value value) {
  bool isBuffer = false;
  if (napi_is_buffer(env, value, &isBuffer) != napi_ok || !isBuffer) {
    return nil;
  }
  void *data = NULL;
  size_t length = 0;
  if (napi_get_buffer_info(env, value, &data, &length) != napi_ok || data == NULL ||
      length < sizeof(void *)) {
    return nil;
  }
  void *rawPtr = NULL;
  memcpy(&rawPtr, data, sizeof(void *));
  if (rawPtr == NULL) {
    return nil;
  }
  NSView *view = (__bridge NSView *)rawPtr;
  return [view window];
}

static void applyFloatingBehavior(NSWindow *window) {
  NSWindowCollectionBehavior behavior =
      NSWindowCollectionBehaviorCanJoinAllSpaces |
      NSWindowCollectionBehaviorFullScreenAuxiliary |
      NSWindowCollectionBehaviorStationary |
      NSWindowCollectionBehaviorIgnoresCycle;
  [window setCollectionBehavior:behavior];
  [window setLevel:NSStatusWindowLevel + 1];
  [window setHidesOnDeactivate:NO];
  [window setCanHide:NO];
  [window setExcludedFromWindowsMenu:YES];
  if ([window isKindOfClass:[NSPanel class]]) {
    NSPanel *panel = (NSPanel *)window;
    [panel setFloatingPanel:YES];
    [panel setBecomesKeyOnlyIfNeeded:NO];
  }
}

static napi_value configure(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_value result;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  bool ok = false;
  if (argc >= 1 && NSThread.isMainThread) {
    NSWindow *window = windowFromHandleArg(env, argv[0]);
    if (window != nil) {
      applyFloatingBehavior(window);
      ok = true;
    }
  }
  napi_get_boolean(env, ok, &result);
  return result;
}

static napi_value orderFront(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_value result;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  bool ok = false;
  if (argc >= 1 && NSThread.isMainThread) {
    NSWindow *window = windowFromHandleArg(env, argv[0]);
    bool makeKey = false;
    if (argc >= 2) {
      napi_get_value_bool(env, argv[1], &makeKey);
    }
    if (window != nil) {
      applyFloatingBehavior(window);
      if (makeKey) {
        [window orderFrontRegardless];
        [window makeKeyWindow];
      } else {
        [window orderFrontRegardless];
      }
      ok = true;
    }
  }
  napi_get_boolean(env, ok, &result);
  return result;
}

static napi_value isAppFrontmost(napi_env env, napi_callback_info info) {
  (void)info;
  napi_value result;
  bool frontmost = false;
  if (NSThread.isMainThread) {
    NSRunningApplication *front = NSWorkspace.sharedWorkspace.frontmostApplication;
    frontmost = (front != nil && front.processIdentifier == getpid());
  }
  napi_get_boolean(env, frontmost, &result);
  return result;
}

static void callJs(napi_env env, napi_value jsCallback, void *context, void *data) {
  (void)context;
  if (env == NULL || jsCallback == NULL || data == NULL) {
    return;
  }
  napi_value undefined;
  napi_value arg;
  napi_get_undefined(env, &undefined);
  napi_create_string_utf8(env, (const char *)data, NAPI_AUTO_LENGTH, &arg);
  napi_call_function(env, undefined, jsCallback, 1, &arg, NULL);
}

static void emitEvent(char *eventName) {
  if (workspaceCallback != NULL && eventName != NULL) {
    napi_call_threadsafe_function(workspaceCallback, eventName, napi_tsfn_nonblocking);
  }
}

static void cleanupMonitor(void *arg) {
  (void)arg;
  NSNotificationCenter *wsCenter = NSWorkspace.sharedWorkspace.notificationCenter;
  NSNotificationCenter *appCenter = NSNotificationCenter.defaultCenter;
  if (wsActivateObserver != nil) {
    [wsCenter removeObserver:wsActivateObserver];
    wsActivateObserver = nil;
  }
  if (wsSpaceObserver != nil) {
    [wsCenter removeObserver:wsSpaceObserver];
    wsSpaceObserver = nil;
  }
  if (appResignObserver != nil) {
    [appCenter removeObserver:appResignObserver];
    appResignObserver = nil;
  }
  if (appBecomeObserver != nil) {
    [appCenter removeObserver:appBecomeObserver];
    appBecomeObserver = nil;
  }
  if (workspaceCallback != NULL) {
    napi_release_threadsafe_function(workspaceCallback, napi_tsfn_abort);
    workspaceCallback = NULL;
  }
}

static napi_value startWorkspaceMonitor(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_value result;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  napi_valuetype argType = napi_undefined;
  if (workspaceCallback == NULL && argc == 1 && NSThread.isMainThread &&
      napi_typeof(env, argv[0], &argType) == napi_ok && argType == napi_function) {
    napi_value name;
    napi_create_string_utf8(env, "floatingPanelWorkspaceMonitor", NAPI_AUTO_LENGTH, &name);
    if (napi_create_threadsafe_function(env, argv[0], NULL, name, 0, 1, NULL, NULL, NULL, callJs,
                                        &workspaceCallback) == napi_ok) {
      napi_unref_threadsafe_function(env, workspaceCallback);
      NSNotificationCenter *wsCenter = NSWorkspace.sharedWorkspace.notificationCenter;
      NSNotificationCenter *appCenter = NSNotificationCenter.defaultCenter;
      pid_t selfPid = getpid();
      wsActivateObserver = [wsCenter
          addObserverForName:NSWorkspaceDidActivateApplicationNotification
                      object:nil
                       queue:NSOperationQueue.mainQueue
                  usingBlock:^(NSNotification *note) {
                    NSRunningApplication *app =
                        note.userInfo[NSWorkspaceApplicationKey];
                    if (app != nil && app.processIdentifier == selfPid) {
                      emitEvent(eventOrcaActive);
                    } else {
                      emitEvent(eventOtherActive);
                    }
                  }];
      wsSpaceObserver = [wsCenter
          addObserverForName:NSWorkspaceActiveSpaceDidChangeNotification
                      object:nil
                       queue:NSOperationQueue.mainQueue
                  usingBlock:^(NSNotification *note) {
                    (void)note;
                    emitEvent(eventSpaceChanged);
                  }];
      appResignObserver = [appCenter
          addObserverForName:NSApplicationDidResignActiveNotification
                      object:nil
                       queue:NSOperationQueue.mainQueue
                  usingBlock:^(NSNotification *note) {
                    (void)note;
                    emitEvent(eventOtherActive);
                  }];
      appBecomeObserver = [appCenter
          addObserverForName:NSApplicationDidBecomeActiveNotification
                      object:nil
                       queue:NSOperationQueue.mainQueue
                  usingBlock:^(NSNotification *note) {
                    (void)note;
                    emitEvent(eventOrcaActive);
                  }];
      napi_add_env_cleanup_hook(env, cleanupMonitor, NULL);
    }
  }
  napi_get_boolean(env, workspaceCallback != NULL, &result);
  return result;
}

static napi_value initialize(napi_env env, napi_value exports) {
  napi_value fnConfigure;
  napi_value fnOrderFront;
  napi_value fnIsFrontmost;
  napi_value fnStartMonitor;
  napi_create_function(env, "configure", NAPI_AUTO_LENGTH, configure, NULL, &fnConfigure);
  napi_create_function(env, "orderFront", NAPI_AUTO_LENGTH, orderFront, NULL, &fnOrderFront);
  napi_create_function(env, "isAppFrontmost", NAPI_AUTO_LENGTH, isAppFrontmost, NULL,
                       &fnIsFrontmost);
  napi_create_function(env, "startWorkspaceMonitor", NAPI_AUTO_LENGTH, startWorkspaceMonitor, NULL,
                       &fnStartMonitor);
  napi_set_named_property(env, exports, "configure", fnConfigure);
  napi_set_named_property(env, exports, "orderFront", fnOrderFront);
  napi_set_named_property(env, exports, "isAppFrontmost", fnIsFrontmost);
  napi_set_named_property(env, exports, "startWorkspaceMonitor", fnStartMonitor);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, initialize)
