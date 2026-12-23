// What the Mac app needs from AppKit and Blood's window does not give: the right button, menus,
// and a text view for notes. It decides nothing; `app.blood` asks each turn.
#import <AppKit/AppKit.h>
#import <CoreText/CoreText.h>
#import <objc/runtime.h>

extern void *blood_mac_nswindow(uint64_t host);
extern uint64_t blood_ui_post_event(uint64_t host, uint64_t kind, uint64_t mods, int64_t a, int64_t b);

static const uint64_t LIFE_WAKE = 0x4100;

enum { LIFE_ESCAPE = 1, LIFE_SAVE = 2, LIFE_TAB = 4, LIFE_HAS_KEYBOARD = 8, LIFE_BACKTAB = 16 };
enum { LIFE_ON = 1, LIFE_APART = 2 };

static uint64_t g_host;
static uint64_t g_right;
static void (*g_mouse_down)(id, SEL, NSEvent *);

static void life_wake(void) { blood_ui_post_event(g_host, LIFE_WAKE, 0, 0, 0); }

static NSColor *life_color(uint32_t rgb) {
    return [NSColor colorWithSRGBRed:((rgb >> 16) & 0xff) / 255.0 green:((rgb >> 8) & 0xff) / 255.0 blue:(rgb & 0xff) / 255.0 alpha:1];
}

static NSString *life_string(const uint8_t *bytes, uint64_t len) {
    return [[NSString alloc] initWithBytes:bytes length:len encoding:NSUTF8StringEncoding] ?: @"";
}

static void life_press(NSView *view, NSEvent *event) {
    NSPoint at = [view convertPoint:event.locationInWindow fromView:nil];
    uint64_t x = (uint64_t)llround(MAX(at.x, 0) * 16), y = (uint64_t)llround(MAX(at.y, 0) * 16);
    g_right = ((x + 1) << 32) | y;
    life_wake();
}

static void life_right_down(id self, SEL cmd, NSEvent *event) { life_press(self, event); }

static void life_mouse_down(id self, SEL cmd, NSEvent *event) {
    if (event.modifierFlags & NSEventModifierFlagControl) life_press(self, event);
    else g_mouse_down(self, cmd, event);
}

static NSView *life_board(void) {
    NSWindow *window = (__bridge NSWindow *)blood_mac_nswindow(g_host);
    for (NSView *view in window.contentView.subviews)
        if ([view isKindOfClass:NSClassFromString(@"UiMetalView")]) return view;
    return nil;
}

static NSFont *g_font;

/// Takes over the window's clicks once it exists. Safe to call each turn.
uint64_t life_mac_start(uint64_t host, const uint8_t *font, uint64_t font_len) {
    @autoreleasepool {
        g_host = host;
        static BOOL hooked;
        Class board = NSClassFromString(@"UiMetalView");
        if (hooked || !board || !life_board()) return hooked;
        hooked = YES;
        g_mouse_down = (void (*)(id, SEL, NSEvent *))class_getMethodImplementation(board, @selector(mouseDown:));
        class_replaceMethod(board, @selector(mouseDown:), (IMP)life_mouse_down, "v@:@");
        class_replaceMethod(board, @selector(rightMouseDown:), (IMP)life_right_down, "v@:@");
        NSURL *url = [NSURL fileURLWithPath:life_string(font, font_len)];
        NSArray *found = CFBridgingRelease(CTFontManagerCreateFontDescriptorsFromURL((__bridge CFURLRef)url));
        if (found.count) g_font = [NSFont fontWithDescriptor:(__bridge NSFontDescriptor *)(__bridge CTFontDescriptorRef)found[0] size:16];
        return 1;
    }
}

/// The last right or Control press since the last call, as `(x + 1) << 32 | y` in sixteenths of a point. 0 when none.
uint64_t life_mac_right(void) {
    uint64_t right = g_right;
    g_right = 0;
    return right;
}

static CFTimeInterval life_since(CGEventType type) {
    return MAX(CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState, type), 0);
}

/// Whether the left button is up right now, whatever events have arrived.
uint64_t life_mac_button_up(void) { return !(NSEvent.pressedMouseButtons & 1); }

/// Milliseconds since the person last typed, pressed, dragged or scrolled.
uint64_t life_mac_input_age_ms(void) {
    CFTimeInterval age = MIN(life_since(kCGEventKeyDown), life_since(kCGEventLeftMouseDown));
    age = MIN(age, MIN(life_since(kCGEventLeftMouseDragged), life_since(kCGEventScrollWheel)));
    return (uint64_t)(age * 1000);
}

/// Whether the last thing the person did was a key, not a mouse button.
uint64_t life_mac_keyed(void) {
    CFTimeInterval press = MIN(life_since(kCGEventLeftMouseDown), life_since(kCGEventLeftMouseUp));
    press = MIN(press, MIN(life_since(kCGEventRightMouseDown), life_since(kCGEventRightMouseUp)));
    return life_since(kCGEventKeyDown) < press;
}

@interface LifeChoice : NSObject
@property NSInteger chosen;
- (void)take:(NSMenuItem *)item;
@end
@implementation LifeChoice
- (void)take:(NSMenuItem *)item { self.chosen = item.tag + 1; }
@end

/// `spec` holds one line per choice: flags, group and name between tabs.
static NSMenu *life_build_menu(NSString *spec, LifeChoice *target) {
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@""];
    menu.autoenablesItems = NO;
    NSMenu *sub = nil;
    NSString *group = @"";
    NSInteger number = 0;
    for (NSString *line in [spec componentsSeparatedByString:@"\n"]) {
        NSArray<NSString *> *part = [line componentsSeparatedByString:@"\t"];
        if (part.count != 3) continue;
        int flags = part[0].intValue;
        if (flags & LIFE_APART && ![menu.itemArray.lastObject isSeparatorItem] && (!part[1].length || !sub)) [menu addItem:NSMenuItem.separatorItem];
        if (![part[1] isEqualToString:group]) {
            group = part[1];
            sub = nil;
            if (group.length) {
                sub = [[NSMenu alloc] initWithTitle:group];
                sub.autoenablesItems = NO;
                [menu addItemWithTitle:group action:nil keyEquivalent:@""].submenu = sub;
            }
        }
        NSMenuItem *item = [sub ?: menu addItemWithTitle:part[2] action:@selector(take:) keyEquivalent:@""];
        item.target = target;
        item.tag = number++;
        item.state = flags & LIFE_ON ? NSControlStateValueOn : NSControlStateValueOff;
    }
    return menu;
}

/// Shows a menu at a point of the window and waits for it to close. Returns the chosen line's number plus 1, or 0.
uint64_t life_mac_menu(const uint8_t *spec, uint64_t len, uint64_t x, uint64_t y) {
    @autoreleasepool {
        NSView *board = life_board();
        if (!board) return 0;
        LifeChoice *target = [LifeChoice new];
        NSMenu *menu = life_build_menu(life_string(spec, len), target);
        [menu popUpMenuPositioningItem:nil atLocation:NSMakePoint(x / 16.0, y / 16.0) inView:board];
        return (uint64_t)target.chosen;
    }
}

static uint64_t g_notes_said;

/// The words and the hint for when there are none are drawn here, from the view's own string, so the two can't
/// disagree. The shared screen draws no hint under this view.
@interface LifeNotes : NSTextView <NSTextViewDelegate>
@property NSUndoManager *history;
@property(nonatomic, copy) NSString *hint;
@end

@implementation LifeNotes
- (void)setHint:(NSString *)hint {
    if ([hint isEqualToString:_hint]) return;
    _hint = [hint copy];
    self.needsDisplay = YES;
}
/// Laid out as typed words are, so it sits where they will.
- (void)drawHint {
    NSMutableParagraphStyle *style = [NSMutableParagraphStyle new];
    style.paragraphSpacing = 4;
    NSTextStorage *words = [[NSTextStorage alloc] initWithString:self.hint ?: @""
        attributes:@{NSFontAttributeName: self.font, NSForegroundColorAttributeName: life_color(0x9a9aa1), NSParagraphStyleAttributeName: style}];
    NSLayoutManager *layout = [NSLayoutManager new];
    NSTextContainer *box = [[NSTextContainer alloc] initWithSize:NSMakeSize(self.textContainer.size.width, CGFLOAT_MAX)];
    box.lineFragmentPadding = self.textContainer.lineFragmentPadding;
    [layout addTextContainer:box];
    [words addLayoutManager:layout];
    [layout drawGlyphsForGlyphRange:[layout glyphRangeForTextContainer:box] atPoint:self.textContainerOrigin];
}
- (void)drawRect:(NSRect)dirty {
    CGContextRef context = NSGraphicsContext.currentContext.CGContext;
    CGContextSaveGState(context);
    // Blood draws its text without font smoothing. With it, these words would look heavier than the rest.
    CGContextSetAllowsFontSmoothing(context, false);
    [super drawRect:dirty];
    // The string holds the text an input method is still composing, too.
    if (!self.string.length) [self drawHint];
    CGContextRestoreGState(context);
}
// A change can show or take away the hint, which reaches further than the changed words.
- (void)didChangeText { [super didChangeText]; self.needsDisplay = YES; }
- (void)setString:(NSString *)string { super.string = string; self.needsDisplay = YES; }
- (void)setMarkedText:(id)string selectedRange:(NSRange)selected replacementRange:(NSRange)replaced {
    [super setMarkedText:string selectedRange:selected replacementRange:replaced];
    self.needsDisplay = YES;
}
- (void)unmarkText { [super unmarkText]; self.needsDisplay = YES; }
- (void)textDidChange:(NSNotification *)note { life_wake(); }
- (BOOL)becomeFirstResponder { life_wake(); return [super becomeFirstResponder]; }
- (BOOL)resignFirstResponder { life_wake(); return [super resignFirstResponder]; }
- (NSUndoManager *)undoManagerForTextView:(NSTextView *)view { return self.history; }
- (void)say:(uint64_t)what { g_notes_said |= what; life_wake(); }
- (BOOL)textView:(NSTextView *)view doCommandBySelector:(SEL)command {
    if (command == @selector(cancelOperation:) || command == @selector(complete:)) [self say:LIFE_ESCAPE];
    else if (command == @selector(insertTab:)) { [self.window makeFirstResponder:life_board()]; [self say:LIFE_TAB]; }
    else if (command == @selector(insertBacktab:)) { [self.window makeFirstResponder:life_board()]; [self say:LIFE_BACKTAB]; }
    else return NO;
    return YES;
}
/// The menu bar has no Undo, and Command-Return means nothing to a text view.
- (BOOL)performKeyEquivalent:(NSEvent *)event {
    if (self.window.firstResponder != self || !(event.modifierFlags & NSEventModifierFlagCommand)) return [super performKeyEquivalent:event];
    if (event.keyCode == 36 || event.keyCode == 76) [self say:LIFE_SAVE];
    else if ([event.charactersIgnoringModifiers.lowercaseString isEqualToString:@"z"]) {
        if (event.modifierFlags & NSEventModifierFlagShift) [self.history redo];
        else [self.history undo];
    } else return [super performKeyEquivalent:event];
    return YES;
}
@end

/// The part of the slot that is on screen. The text view sits in it.
@interface LifeShown : NSView
@end
@implementation LifeShown
- (BOOL)isFlipped { return YES; }
@end

/// Holds the notes beside Blood's view and takes no room of its own. Blood draws a dialog on an overlay above such
/// views, and keeps keys and drags from one that the dialog covers. So the holder is drawn above the overlay, and
/// having no area it counts as covered by nothing.
@interface LifeClip : NSView
@end
@implementation LifeClip
- (NSView *)hitTest:(NSPoint)point {
    for (NSView *child in self.subviews.reverseObjectEnumerator) {
        NSView *hit = [child hitTest:[self convertPoint:point fromView:self.superview]];
        if (hit) return hit;
    }
    return nil;
}
@end

static LifeClip *g_clip;
static LifeShown *g_shown;
static NSView *(*g_overlay_hit)(id, SEL, NSPoint);

/// The overlay lets a click through where the notes are, which are drawn above it.
static NSView *life_overlay_hit(NSView *self, SEL cmd, NSPoint point) {
    if (g_shown && NSPointInRect(point, g_shown.frame)) return nil;
    return g_overlay_hit(self, cmd, point);
}
static NSScrollView *g_scroll;
static LifeNotes *g_notes;

static void life_make_notes(void) {
    Class overlay = NSClassFromString(@"UiOverlayMetalView");
    if (overlay && !g_overlay_hit) {
        g_overlay_hit = (NSView *(*)(id, SEL, NSPoint))class_getMethodImplementation(overlay, @selector(hitTest:));
        class_replaceMethod(overlay, @selector(hitTest:), (IMP)life_overlay_hit, "@@:{CGPoint=dd}");
    }
    g_clip = [[LifeClip alloc] initWithFrame:NSZeroRect];
    g_clip.clipsToBounds = NO;
    g_clip.wantsLayer = YES;
    g_shown = [[LifeShown alloc] initWithFrame:NSZeroRect];
    g_shown.clipsToBounds = YES;
    [g_clip addSubview:g_shown];
    g_scroll = [[NSScrollView alloc] initWithFrame:NSZeroRect];
    g_scroll.drawsBackground = NO;
    g_scroll.hasVerticalScroller = YES;
    g_scroll.autohidesScrollers = YES;
    g_scroll.scrollerStyle = NSScrollerStyleOverlay;
    // TextKit 1 draws the words in `drawRect:`, with the hint.
    g_notes = [[LifeNotes alloc] initUsingTextLayoutManager:NO];
    g_notes.history = [NSUndoManager new];
    g_notes.delegate = g_notes;
    g_notes.richText = NO;
    g_notes.importsGraphics = NO;
    g_notes.allowsUndo = YES;
    g_notes.drawsBackground = NO;
    g_notes.font = g_font ?: [NSFont systemFontOfSize:16];
    g_notes.textColor = life_color(0xededf0);
    g_notes.insertionPointColor = life_color(0xf59e0b);
    g_notes.textContainerInset = NSMakeSize(12, 10);
    g_notes.textContainer.lineFragmentPadding = 0;
    g_notes.verticallyResizable = YES;
    g_notes.horizontallyResizable = NO;
    g_notes.autoresizingMask = NSViewWidthSizable;
    g_notes.textContainer.widthTracksTextView = YES;
    g_notes.accessibilityLabel = @"Notes";
    g_scroll.documentView = g_notes;
    [g_shown addSubview:g_scroll];
}

/// Removes the text view and its undo history.
void life_mac_notes_close(void) {
    @autoreleasepool {
        if (!g_clip) return;
        if (g_clip.window.firstResponder == g_notes) [g_clip.window makeFirstResponder:life_board()];
        [g_clip removeFromSuperview];
        g_clip = nil;
        g_shown = nil;
        g_scroll = nil;
        g_notes = nil;
        g_notes_said = 0;
    }
}

/// Puts the text view over the slot and shows the part inside `clip`, both in sixteenths of a point of the window.
/// A slot out of sight leaves an empty clip, so the view keeps the keyboard and its words. A new one starts with `text`.
void life_mac_notes_place(const uint8_t *text, uint64_t len, int64_t x, int64_t y, int64_t w, int64_t h,
                          int64_t clip_x, int64_t clip_y, int64_t clip_w, int64_t clip_h) {
    @autoreleasepool {
        NSView *board = life_board();
        if (!board) return;
        BOOL fresh = !g_clip;
        if (fresh) life_make_notes();
        NSRect slot = NSMakeRect(x / 16.0, y / 16.0, w / 16.0, h / 16.0);
        NSRect shown = NSIntersectionRect(slot, NSMakeRect(clip_x / 16.0, clip_y / 16.0, clip_w / 16.0, clip_h / 16.0));
        NSView *root = board.superview;
        g_shown.frame = [board convertRect:shown toView:root];
        g_scroll.frame = NSMakeRect(slot.origin.x - shown.origin.x, slot.origin.y - shown.origin.y, slot.size.width, slot.size.height);
        if (NSIsEmptyRect(shown)) g_shown.frame = NSMakeRect(g_shown.frame.origin.x, g_shown.frame.origin.y, 0, 0);
        g_notes.minSize = NSMakeSize(0, slot.size.height);
        if (fresh) g_notes.frame = NSMakeRect(0, 0, slot.size.width, slot.size.height);
        if (!g_clip.superview) [root addSubview:g_clip positioned:NSWindowAbove relativeTo:board];
        g_clip.layer.zPosition = 1;
        if (fresh) {
            g_notes.string = life_string(text, len);
            g_notes.selectedRange = NSMakeRange(g_notes.string.length, 0);
        }
    }
}

/// The words the text view shows while it holds none, a line for each paragraph.
void life_mac_notes_hint(const uint8_t *words, uint64_t len) {
    @autoreleasepool { g_notes.hint = life_string(words, len); }
}

void life_mac_notes_focus(void) {
    @autoreleasepool { [g_clip.window makeFirstResponder:g_notes]; }
}

/// What happened in the text view since the last call, and whether it has the keyboard now.
uint64_t life_mac_notes_take(void) {
    @autoreleasepool {
        uint64_t said = g_notes_said;
        g_notes_said = 0;
        if (g_notes && g_clip.window.firstResponder == g_notes) said |= LIFE_HAS_KEYBOARD;
        return said;
    }
}

/// Copies the text into `out` when it fits, and returns its length in bytes.
uint64_t life_mac_notes_text(uint8_t *out, uint64_t cap) {
    @autoreleasepool {
        NSData *data = [g_notes.string dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:YES];
        if (data.length <= cap) memcpy(out, data.bytes, data.length);
        return data.length;
    }
}
