#import <AppKit/AppKit.h>
#include <node_api.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static napi_threadsafe_function workspaceCallback;
static id wsActivateObserver;
static id wsSpaceObserver;
static id appResignObserver;
static id appBecomeObserver;
static BOOL filePanelInFlight = NO;

static char eventOrcaActive[] = "orca-active";
static char eventOtherActive[] = "other-active";
static char eventSpaceChanged[] = "space-changed";

typedef struct {
  char **paths;
  size_t count;
  napi_threadsafe_function tsfn;
} OpenFilePanelResult;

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

static void callOpenFilePanelJs(napi_env env, napi_value jsCallback, void *context, void *data) {
  (void)context;
  OpenFilePanelResult *payload = (OpenFilePanelResult *)data;
  if (payload == NULL) {
    return;
  }
  if (env != NULL && jsCallback != NULL) {
    napi_value undefined;
    napi_value array;
    napi_get_undefined(env, &undefined);
    napi_create_array_with_length(env, payload->count, &array);
    for (size_t i = 0; i < payload->count; i++) {
      napi_value str;
      const char *utf8 = payload->paths[i] != NULL ? payload->paths[i] : "";
      napi_create_string_utf8(env, utf8, NAPI_AUTO_LENGTH, &str);
      napi_set_element(env, array, (uint32_t)i, str);
    }
    napi_call_function(env, undefined, jsCallback, 1, &array, NULL);
  }
  if (payload->tsfn != NULL) {
    napi_release_threadsafe_function(payload->tsfn, napi_tsfn_release);
  }
  if (payload->paths != NULL) {
    for (size_t i = 0; i < payload->count; i++) {
      free(payload->paths[i]);
    }
    free(payload->paths);
  }
  free(payload);
}

static napi_value openFilePanel(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_value result;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  bool started = false;
  napi_valuetype cbType = napi_undefined;
  if (!filePanelInFlight && argc == 3 && NSThread.isMainThread &&
      napi_typeof(env, argv[2], &cbType) == napi_ok && cbType == napi_function) {
    NSWindow *hostWindow = windowFromHandleArg(env, argv[0]);
    char titleBuf[256] = {0};
    size_t titleLen = 0;
    napi_valuetype titleType = napi_undefined;
    if (napi_typeof(env, argv[1], &titleType) == napi_ok && titleType == napi_string) {
      napi_get_value_string_utf8(env, argv[1], titleBuf, sizeof(titleBuf), &titleLen);
    }
    napi_value resourceName;
    napi_create_string_utf8(env, "floatingPanelOpenFilePanel", NAPI_AUTO_LENGTH, &resourceName);
    napi_threadsafe_function tsfn = NULL;
    if (napi_create_threadsafe_function(env, argv[2], NULL, resourceName, 0, 1, NULL, NULL, NULL,
                                        callOpenFilePanelJs, &tsfn) == napi_ok &&
        tsfn != NULL) {
      filePanelInFlight = YES;
      NSRunningApplication *previousApp = NSWorkspace.sharedWorkspace.frontmostApplication;
      pid_t selfPid = getpid();
      NSOpenPanel *panel = [NSOpenPanel openPanel];
      panel.canChooseFiles = YES;
      panel.canChooseDirectories = NO;
      panel.allowsMultipleSelection = YES;
      panel.resolvesAliases = YES;
      if (titleLen > 0) {
        NSString *nsTitle = [NSString stringWithUTF8String:titleBuf];
        if (nsTitle != nil) {
          panel.title = nsTitle;
        }
      }
      panel.floatingPanel = YES;
      panel.hidesOnDeactivate = NO;
      panel.level = NSStatusWindowLevel + 2;
      panel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces |
                                 NSWindowCollectionBehaviorFullScreenAuxiliary |
                                 NSWindowCollectionBehaviorMoveToActiveSpace;
      NSScreen *targetScreen = (hostWindow != nil && hostWindow.screen != nil)
                                   ? hostWindow.screen
                                   : NSScreen.mainScreen;

      [panel beginWithCompletionHandler:^(NSModalResponse response) {
        filePanelInFlight = NO;
        OpenFilePanelResult *payload =
            (OpenFilePanelResult *)calloc(1, sizeof(OpenFilePanelResult));
        if (payload != NULL) {
          payload->tsfn = tsfn;
          if (response == NSModalResponseOK) {
            NSArray<NSURL *> *urls = panel.URLs;
            NSUInteger count = urls.count;
            if (count > 0) {
              payload->paths = (char **)calloc(count, sizeof(char *));
              if (payload->paths != NULL) {
                size_t written = 0;
                for (NSURL *url in urls) {
                  NSString *path = url.path;
                  if (path != nil && path.length > 0) {
                    const char *utf8 = path.UTF8String;
                    if (utf8 != NULL) {
                      payload->paths[written++] = strdup(utf8);
                    }
                  }
                }
                payload->count = written;
              }
            }
          }
          if (napi_call_threadsafe_function(tsfn, payload, napi_tsfn_nonblocking) != napi_ok) {
            napi_release_threadsafe_function(tsfn, napi_tsfn_abort);
            if (payload->paths != NULL) {
              for (size_t i = 0; i < payload->count; i++) {
                free(payload->paths[i]);
              }
              free(payload->paths);
            }
            free(payload);
          }
        } else {
          napi_release_threadsafe_function(tsfn, napi_tsfn_abort);
        }

        if (previousApp != nil && previousApp.processIdentifier != selfPid &&
            !previousApp.terminated) {
          [previousApp activateWithOptions:0];
        }
        if (hostWindow != nil) {
          applyFloatingBehavior(hostWindow);
          [hostWindow orderFrontRegardless];
          [hostWindow makeKeyWindow];
          dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(120 * NSEC_PER_MSEC)),
                         dispatch_get_main_queue(), ^{
                           if (hostWindow.isVisible) {
                             applyFloatingBehavior(hostWindow);
                             [hostWindow orderFrontRegardless];
                             [hostWindow makeKeyWindow];
                           }
                         });
        }
      }];

      if (targetScreen != nil) {
        NSRect visible = targetScreen.visibleFrame;
        NSRect frame = panel.frame;
        CGFloat rawW = frame.size.width >= 300.0 ? frame.size.width : 820.0;
        CGFloat rawH = frame.size.height >= 240.0 ? frame.size.height : 520.0;
        CGFloat width = MIN(rawW, MAX(480.0, visible.size.width - 24.0));
        CGFloat height = MIN(rawH, MAX(360.0, visible.size.height - 24.0));
        CGFloat x = visible.origin.x + floor((visible.size.width - width) * 0.5);
        CGFloat y = visible.origin.y + floor((visible.size.height - height) * 0.5);
        [panel setFrame:NSMakeRect(x, y, width, height) display:YES];
      }
      [panel orderFrontRegardless];
      [panel makeKeyAndOrderFront:nil];
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
      [NSRunningApplication.currentApplication
          activateWithOptions:NSApplicationActivateIgnoringOtherApps];
#pragma clang diagnostic pop
      started = true;
    }
  }
  napi_get_boolean(env, started, &result);
  return result;
}

static napi_value initialize(napi_env env, napi_value exports) {
  napi_value fnConfigure;
  napi_value fnOrderFront;
  napi_value fnIsFrontmost;
  napi_value fnStartMonitor;
  napi_value fnOpenFilePanel;
  napi_create_function(env, "configure", NAPI_AUTO_LENGTH, configure, NULL, &fnConfigure);
  napi_create_function(env, "orderFront", NAPI_AUTO_LENGTH, orderFront, NULL, &fnOrderFront);
  napi_create_function(env, "isAppFrontmost", NAPI_AUTO_LENGTH, isAppFrontmost, NULL,
                       &fnIsFrontmost);
  napi_create_function(env, "startWorkspaceMonitor", NAPI_AUTO_LENGTH, startWorkspaceMonitor, NULL,
                       &fnStartMonitor);
  napi_create_function(env, "openFilePanel", NAPI_AUTO_LENGTH, openFilePanel, NULL,
                       &fnOpenFilePanel);
  napi_set_named_property(env, exports, "configure", fnConfigure);
  napi_set_named_property(env, exports, "orderFront", fnOrderFront);
  napi_set_named_property(env, exports, "isAppFrontmost", fnIsFrontmost);
  napi_set_named_property(env, exports, "startWorkspaceMonitor", fnStartMonitor);
  napi_set_named_property(env, exports, "openFilePanel", fnOpenFilePanel);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, initialize)
