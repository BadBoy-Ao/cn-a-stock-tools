# Design System

## Direction

Web Tools Everything is a quiet analytical workspace used in ordinary home and office lighting. The visual strategy is restrained: neutral working surfaces, strong dark text, a teal action color inherited from the original image tool, and a small supporting palette for data categories and status.

## Color

Use OKLCH tokens in CSS. The base canvas is a near-neutral cool gray, the content surface is white, and the sidebar uses a slightly deeper neutral. Teal is reserved for primary actions and selected navigation. Blue, amber, coral, and violet are chart/category colors, not page decoration. Gains and losses always pair color with a sign and label.

## Typography

Use one familiar sans-serif UI stack. Body text is 14-16px, compact labels are 12-13px, page titles are 24-30px, and tabular numbers use `font-variant-numeric: tabular-nums`. Letter spacing remains zero. Headings wrap naturally and never scale with viewport width.

## Layout

Desktop uses a fixed 232px sidebar and a flexible content pane. Summary metrics form one full-width band with internal dividers rather than separate floating cards. Charts and tables sit in unframed page sections or single-purpose panels with at most 8px radius. Mobile collapses navigation into a horizontal module bar and converts wide tables into scrollable regions without hiding columns.

## Components

Buttons use Lucide icons where a familiar symbol exists. Primary actions are teal; secondary actions are neutral; destructive actions use an icon and explicit accessible label. Form controls, panels, menus, tables, empty states, skeletons, errors, and focus rings share one token vocabulary. Cards never contain other cards.

## Motion

Use 160-220ms ease-out transitions for navigation selection, disclosure rows, and feedback. No page-load choreography. Reduced-motion mode removes transforms and shortens transitions to near-instant changes.

## Data Visualization

Charts use solid strokes and flat translucent fills, never decorative gradients. Every chart has labels, tooltips, and a table or list representation. Allocation colors remain stable across views. Estimated and insufficient results use icons and text, not color alone.
