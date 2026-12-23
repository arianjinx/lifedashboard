// Draws the Mac app's notes view in a window that is never put on screen, and fails when its hint shows over words
// or is missing without them. A state's picture with the hint is compared with the same picture with none.
#import <AppKit/AppKit.h>

extern uint64_t life_mac_start(uint64_t, const uint8_t *, uint64_t);
extern void life_mac_notes_place(const uint8_t *, uint64_t, int64_t, int64_t, int64_t, int64_t, int64_t, int64_t, int64_t, int64_t);
extern void life_mac_notes_hint(const uint8_t *, uint64_t);

static NSWindow *window;
void *blood_mac_nswindow(uint64_t host) { return (__bridge void *)window; }
uint64_t blood_ui_post_event(uint64_t host, uint64_t kind, uint64_t mods, int64_t a, int64_t b) { return 1; }

@interface UiMetalView : NSView
@end
@implementation UiMetalView
- (BOOL)isFlipped { return YES; }
@end

static NSString *const HINT = @"Write or dictate everything on your mind, in any order.";
static int failed;

static NSTextView *find(NSView *view) {
    if ([view isKindOfClass:NSTextView.class]) return (NSTextView *)view;
    for (NSView *child in view.subviews) if (find(child)) return find(child);
    return nil;
}

static void hint(NSString *words) { life_mac_notes_hint((const uint8_t *)words.UTF8String, strlen(words.UTF8String)); }

static NSData *picture(NSTextView *notes) {
    NSView *box = notes.enclosingScrollView;
    NSBitmapImageRep *rep = [box bitmapImageRepForCachingDisplayInRect:box.bounds];
    [box cacheDisplayInRect:box.bounds toBitmapImageRep:rep];
    return [NSData dataWithBytes:rep.bitmapData length:rep.bytesPerRow * rep.pixelsHigh];
}

static void check(NSTextView *notes, BOOL wanted, const char *state) {
    hint(HINT);
    NSData *with = picture(notes);
    hint(@"");
    BOOL shown = ![with isEqualToData:picture(notes)];
    hint(HINT);
    if (shown == wanted) return;
    fprintf(stderr, "notes: %s, the hint is %s\n", state, shown ? "shown" : "missing");
    failed = 1;
}

int main(int argc, char **argv) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
        window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 600, 400) styleMask:NSWindowStyleMaskTitled backing:NSBackingStoreBuffered defer:NO];
        window.alphaValue = 0;
        window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
        window.contentView = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 600, 400)];
        [window.contentView addSubview:[[UiMetalView alloc] initWithFrame:window.contentView.bounds]];
        if (argc != 2 || !life_mac_start(1, (const uint8_t *)argv[1], strlen(argv[1]))) return 2;
        life_mac_notes_place((const uint8_t *)"", 0, 320, 320, 8640, 3456, 0, 0, 9600, 6400);
        NSTextView *notes = find(window.contentView);
        if (!notes) return 2;

        check(notes, YES, "empty");
        NSData *as_hint = picture(notes);
        [notes insertText:@"asdasda" replacementRange:notes.selectedRange];
        check(notes, NO, "after typing");
        [notes selectAll:nil];
        [notes deleteBackward:nil];
        check(notes, YES, "after select all and delete");
        [notes setMarkedText:@"ni" selectedRange:NSMakeRange(2, 0) replacementRange:NSMakeRange(NSNotFound, 0)];
        check(notes, NO, "with text an input method is composing");
        [notes setMarkedText:@"" selectedRange:NSMakeRange(0, 0) replacementRange:NSMakeRange(NSNotFound, 0)];
        check(notes, YES, "after the composed text is cleared");
        NSPasteboard *board = [NSPasteboard pasteboardWithUniqueName];
        [board setString:@"pasted" forType:NSPasteboardTypeString];
        [notes readSelectionFromPasteboard:board];
        [notes didChangeText];
        check(notes, NO, "after paste");
        [board releaseGlobally];
        notes.string = @"";
        check(notes, YES, "after clearing");

        // Typed in the hint's colour, the hint's own words must give the same picture: one font, size and place.
        NSColor *ink = notes.textColor;
        [notes insertText:HINT replacementRange:notes.selectedRange];
        notes.textColor = [NSColor colorWithSRGBRed:0x9a / 255.0 green:0x9a / 255.0 blue:0xa1 / 255.0 alpha:1];
        if (![picture(notes) isEqualToData:as_hint]) {
            fprintf(stderr, "notes: the hint does not sit where typed words do, or is not set like them\n");
            failed = 1;
        }
        notes.textColor = ink;
        if (window.isVisible || NSApp.isActive) failed = 1;
    }
    return failed;
}
