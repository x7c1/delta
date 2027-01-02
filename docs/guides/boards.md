# Boards

## Overview

A board is a diagram of boxes (nodes) and arrows (edges) that lives in your
repository as a `.board.json` file. You ask the agent to draw one — the
architecture you are discussing, the steps of a plan — and Delta shows it
beside the conversation.

- The agent draws and changes boards with the `delta-board` command
  ([board-cli.md](board-cli.md)).
- The **Board** button above the conversation opens the session's board in a
  pane beside the conversation, where you can also add, rename, annotate and
  remove its nodes, connect, label and remove its arrows, add, rename, reorder
  and remove its lanes, and add, rename, nest and remove its groups, yourself;
  comment on any of them to ask the agent about it, and resolve a discussion
  once it is answered; and delete a board you no longer need from its tab.
- A board can group its nodes into lanes, drawn as columns side by side: who
  does each step, say, or which system.
- A board can also have groups, drawn as frames around what they hold, one
  inside another: the subnets of a network, say, or the modules of an app.
- Delta lays the board out itself: the file holds the nodes, edges, lanes,
  groups, labels and notes, never a position.
- The pane keeps up with the file: a change the agent makes appears at once,
  and a change made outside Delta appears within a few seconds.

## What a board is

A board has a title, nodes and edges. A node has a label and, optionally, a
note, shown under the label in smaller, muted type with its line breaks. An edge is an arrow from
one node to another, optionally labelled. A board may also have an ordered
list of lanes, and each node may belong to one of them. A lane says whom or
what its nodes belong to: a person, a team, a system, a category.

A board may also have groups. A group is a named container, such as a network
or a module, and says what is inside what: it holds nodes, lanes and other
groups, to any depth, or nothing yet. A node, a lane or a group is directly in
one group at most, and a node in a lane is in the group its lane is in.

The file is plain JSON in the session's working directory, so it is committed,
diffed and reviewed like any other file. Its format and the rules it follows are in the
[board API guide](api/boards.md).

## Drawing a board

Ask the agent in the conversation — for example, "draw the request flow as a
board". A Claude session that Delta launches has the `delta-board` command
and a skill that tells the agent how to use it, so the agent creates the
board file and adds its nodes and edges. Before creating a new board, the
agent proposes where to save it — a `.board.json` path in the working
directory — and its title, and waits for your answer; it does not ask when
your request already names the path or its directory ("draw the request flow
as a board in `docs/`"). Ask again to change it. Codex sessions do not have
the command.

## Opening the board

Press **Board** at the top right of the conversation, and close the board
with the `»` button at the pane's top right. Whether the board is open is
remembered per session, across reloads.

On a wide window the board is a column of its own, between the conversation
and the terminal (or the comms log), and each is opened and closed on its own.
Drag the left edge of the board or of the terminal to resize that column; each
width is remembered across reloads. When the window is too narrow for both at
the widths you set, the board gives way first, so the conversation keeps room
and the terminal keeps its width.

On a narrow window there is room for one pane at a time: the board covers the
terminal or comms log, and that window comes back when you close the board.
The terminal stays attached while the board covers it.

When the session has no board yet, the pane says so. Otherwise a row
of tabs floats over the drawing's top left, one for each board, even when there
is only one, in the order of their paths. A tab names its board by title, with the file's path beside any title
two boards share; a long title is cut short, and pointing at the tab shows it
in full with the board's path. Click a tab to show that board, and
double-click it to change the board's title in place, the way a node is
renamed: Enter, or leaving the input, saves the title; Escape cancels; an
empty or unchanged title changes nothing. The board keeps its id and its
file, and Ctrl+Z undoes the change like any other edit. When the tabs
do not fit, the row fades out at the end with more of them, scrolls sideways,
with the mouse wheel too, and keeps the chosen tab in view. The board you choose stays chosen for that session, across page reloads too, until
it is no longer listed: then the pane shows the first board again.

A board file Delta cannot read — invalid JSON, or a board written by a newer
version of Delta — shows the reason and the file's path instead of a diagram.

### Deleting a board

Point at a tab, or move the keyboard focus to it, and a `×` appears at its
right end, as on a browser's tab. Pressing it asks first: the dialog names
the board by its title and path, and says the file will be deleted and that
Ctrl+Z cannot bring it back. Cancel (or Escape) deletes nothing; **Delete**
removes the `.board.json` file, and nothing else. If it was the board shown,
the pane shows the tab to its right, or the one to its left when it was the
last; deleting the only board leaves the pane saying the session has no board
yet. Every other pane showing the session's boards drops the tab as well. The
agent deletes a board with `delta-board rm-board`, which its skill tells it to
run only when you ask for that.

Only the file goes. What Delta keeps of the board in its own database, by the
board's id — its discussions, its layout, the changes recorded for the
agent and what the agent has read of them — stays, because the same board can
still live in another worktree or branch. Restoring the file, with git say,
brings its discussions and layout back. Delta removes them only once no board
with that id has been listed or opened for 90 days, when it next starts
([What is kept by a board's id](api/boards.md#what-is-kept-by-a-boards-id)).
A deletion is not one of your edits, so it is not in the undo history.

## Reading the board

Drag the background to pan, scroll or pinch to zoom, and use the buttons in
the bottom-left corner to zoom or fit the whole board in view. The zoom goes in
steps of 10%, and of 5% below 50%. The number among the buttons is the zoom in
per cent; click it to go to 100%. An arrow's
label sits on the arrow, near the node it leaves and clear of other arrows; Delta
spreads the nodes to make room for it. Labels side by side keep room between
them for the comment badge beside a label, whether it has comments or not, so
that at 100% or closer the badge never covers the next label and adding a comment moves
nothing. Where other arrows or labels leave it no
place there, the label stands right beside its arrow instead, closer to it than
to any other. An arrow from a node to
itself is a small loop that comes back in above where it left, with its label
beside it. It is at the node's right; in a lane, it is at the left when more of the
node's other arrows lead right. Point at an
arrow or its label to highlight that arrow in the accent colour, so you can
tell which arrow a label belongs to. Point at a node to highlight the arrows
joined to it: those leaving it solid, those coming into it dashed. They stay
highlighted while the node is selected.

Delta places the nodes top to bottom along the arrows, routes the arrows
around them, and sizes each node to its text. Where arrows go round in a
cycle that no other arrow leads into, such as
Internet → ALB → app → NAT → Internet, the cycle's first node in the board's
order goes at the top, and the arrow back to it leads up, whatever order the
arrows were drawn in. That holds whether the nodes are in lanes, in groups, in
groups inside other groups, or in none, as long as, when the first node is in
a lane, every node of the cycle is in a lane of the same group, or in a lane
outside every group when the first node's lane is. A board is
fitted to the pane when it is first shown: a large one is shrunk until all of it is in view, and
a small one is shown at its own size, not enlarged to fill the pane. The fit
button does the same. After that the pane keeps your pan and zoom, and the
comment drawer if it was open, and its height, for each board: they are as you left them when
you come back from another tab, reopen the pane or reload the page. If the
view you left no longer shows any of the board, it is fitted again.

### Reading a board with lanes

Each lane is a column, in the board's order from left to right: a quiet band
behind the nodes with the lane's name in the middle of its top. A little space
separates two lanes, so they can be told apart on a drawing zoomed out. A column
is as wide as its nodes need, with room for the arrows that run down beside
them, and widens to fit its lane's name, up to a limit; a longer name is cut
short. The lane's nodes stand inside it, so read across to see who or what a
node belongs to, and down to follow the steps.

- A node stands one step below the lowest of the nodes in lanes that have an
  arrow to it. An arrow that leads back to an earlier step, as "try again"
  does, goes up instead and moves nothing. In a cycle that no other arrow
  leads into, the arrow back is the one into the cycle's first node.
- Nodes of one lane on the same step stand side by side, and the lane widens.
  They keep the board's order unless another makes fewer arrows cross.
- Nodes with no arrow to or from another node in a lane are stacked down their
  lane, in the board's order, below the lane's steps, so a board can use lanes
  just to sort its nodes into categories.
- A lane with no nodes still has its column.

The arrows run between the rows and between the lanes, or down a stretch of a
lane that has no node, never through a node.

A board may mix nodes in lanes with nodes in none. The lanes then stand
together as one block, and the other nodes are placed around it, in the
direction of the arrows, or to its left when no arrow joins them to it; on a
board that has groups too, those go on rows with it instead (see
[Reading a board with groups](#reading-a-board-with-groups)). But for the strip
at its top with the lane's name, a band is part of the drawing's empty space:
clicking and dragging on it act as they do outside the lanes. How to change the
lanes is under [Editing lanes](#editing-lanes).

### Reading a board with groups

Each group is a dashed frame around everything in it, with its name at the top.
A frame inside another is a group inside that group, so read inwards to see what
is part of what; whatever stands outside a frame is not in that group.

- The arrows lead down here too, from frame to frame as from node to node. When
  they run both ways between frames, the frames are ordered so that as few arrows
  as possible lead back up. Where several orders do equally well, the frames
  stand in the one closest to that in which you meet them as you follow the
  arrows.
- What no arrow joins stands side by side, on several rows where a single row
  would make the frame too wide: the rows break where the frame comes nearest to
  three wide and two high. Groups, lanes and nodes that arrows join come first,
  single nodes after them on rows of their own. Which row something is in means
  nothing.
  - Where arrows join part of what is in a frame to something outside it, the
    rest stands to the right of that part, or below it.
  - Several such parts, as groups that one node outside leads to, are put on
    rows too where that brings their frame nearer to three wide and two high and
    makes no more arrows cross. Where there are only nodes among them, no groups
    or lanes, the whole drawing is what has to come nearer, so they stay side by
    side in a drawing that is tall already.
  - What is in no group is treated the same, on a board that has groups.
  - Adding, renaming or removing something can move a break, and with it all that
    follows.
- Lanes in a group stand side by side inside its frame, and are read as lanes
  are elsewhere, with steps of their own: a step in one group is not level with
  the same step in another, or with that of lanes in no group.
- A group's name always stands at the left of the frame's top, and arrows come in
  at the right of it: what is in the frame moves to the right where it has to.
  Should an arrow run through a name all the same, the name is drawn over it.
- A frame widens to fit its name, up to the limit a lane has; a longer name is
  cut short. A group with nothing in it still has its frame.

Except for its name, a frame is part of the drawing's empty space: clicking and
dragging on it act as they do outside the frames, and a double-click adds a node
in the group. How to change the groups is under
[Editing groups](#editing-groups).

## Editing nodes

You can change a board's nodes right on the drawing.

- **Select** a node by clicking it. It is outlined, and a small toolbar
  appears just above it (below it when there is no room above) with **+**
  (Add after), **Note**, on a board with lanes or groups the button for
  what the node is in (Lane, Group, or Lane or group, see
  [Moving a node](#moving-a-node-to-a-lane-or-a-group)), the discussion icon
  (Discussions) and **×** (Remove), each icon named by its tooltip. The toolbar
  goes a moment after the pointer has left both it and the node, so it does not
  cover the drawing; point at the node again to bring it back. Hidden, it is
  still there for the keyboard: Tab reaches its buttons, and it shows again as
  soon as one of them has the focus. The toolbars of arrows, lanes and groups do
  the same. Selecting the node also opens its comments under the drawing
  (see [Commenting on the board](#commenting-on-the-board)). Click empty space or
  press Escape to clear the selection, which closes them too. A node the pane cuts off, or one under
  the buttons at the drawing's left, is brought into view when you select or edit
  it.
- **Add after** adds a node joined by a new arrow from the selected one and
  opens a name input on it. The add-node tool (a box with a small
  **+** beside it) in the column of drawing tools at the drawing's top left, or
  a double-click on empty space, adds a node joined to nothing. A node added
  after another goes in the same lane or group as it. One added by a double-click
  goes in the lane under the pointer, or else in the innermost group there. One
  added by a double-click outside both, or with the tool, goes in neither. The
  drawing tools are apart from the zoom controls at the bottom left, and are
  shown whenever the board can be edited, even when it has no nodes. The new
  node is drawn dashed until you confirm its name with Enter or by leaving the input;
  Escape, or an empty name, drops it. Nothing is written until you confirm.
- **Rename** the selected node by Enter, or by a double-click on it anywhere
  but on its note: either turns its label into an input in place. Enter, or leaving the
  input, saves the new name; Escape cancels; an empty or unchanged name
  changes nothing.
- **Note**, or a double-click on the note of the selected node, opens a field
  for its note inside the node, under its label; the node grows as you type.
  Ctrl+Enter (Cmd+Enter on a Mac), or leaving the field, saves it; Escape cancels; an
  empty note removes it.
- **Remove**, or Delete or Backspace on the selected node, removes the node
  and its arrows at once, without asking.

The Enter that ends an input method's composition does not save. Delete,
Backspace, Enter and Escape act on the board only while the drawing has the
focus — clicking it gives it the focus, and a ring inside its edge shows it —
never while you type in the conversation, the terminal or any other field.

Each saved edit is written to the board file at once. The agent learns what
you changed the next time it reads the board with `delta-board`
([board-cli.md](board-cli.md#changes)). If Delta refuses an edit — the agent
removed the node in the meantime, say — the pane says why under the drawing
and shows the board as it is in the file.

## Editing arrows

Arrows are edited on the drawing the same way, with the same keys.

- **Connect** two nodes by dragging the small dot at the bottom of a node —
  it shows while the pointer is on the node or the node is selected — to the
  other node. A line follows the pointer, and the node a drop would connect
  to is outlined. Dropping on the same node, on empty space, or on a node
  that already has an arrow from this one adds nothing; an arrow the other
  way is allowed.
- **Select** an arrow by clicking it — anywhere along a band a little wider
  than the line — or its label. It is drawn heavier in the accent colour, and
  a toolbar with the discussion icon (Discussions) and **×** (Remove) appears
  just above its label (above the middle of the arrow when it has none; below
  when there is no room above). Selecting a node, a lane or a group clears it, and
  the other way round; click empty space or press Escape to clear it.
- **Label** the selected arrow by a double-click on it or its label, or
  Enter: either turns the label into an input exactly where it is,
  at its size, that grows as you type; an arrow with no label gets a small
  input at its middle. Enter, or leaving the input, saves the label; Escape cancels;
  an empty label removes it; an unchanged one changes nothing.
- **Remove**, or Delete or Backspace on the selected arrow, removes it at
  once, without asking.

## Editing lanes

Lanes are edited on the drawing too, with the same keys.

- **Add** a lane with the add-lane tool (a column with a small **+**), under
  the add-node tool. A new column, with a name input in its header, appears
  at the right end of the lanes that are in no group. As with a new node, Enter or leaving the input adds the lane, and
  Escape, or an empty name, drops it.
- **Select** a lane by clicking its header, the strip at the top of the column
  with the name. The column is outlined, and a toolbar appears by the name with **←** (Move left), **→** (Move
  right), on a board with groups the group button (Group), the discussion icon
  (Discussions) and **×** (Remove). Selecting a lane clears a selected node,
  arrow or group, and the other way round. Pointing at the header outlines the
  column at once, as lightly as a selected one, so you see what a click would
  select; pointing at the rest of the column marks nothing. A column being
  added, or the one whose comments are open, keeps its own outline.
- **Rename** the selected lane by a double-click on its header, or
  Enter; the input works as a node's name does.
- **Move left** and **Move right** swap the lane with its neighbour among the
  lanes in the same group, or in no group. Move left is disabled on the first of
  them, and Move right on the last.
- **Remove**, or Delete or Backspace on the selected lane, removes it at once,
  without asking. Its nodes stay on the board, in no lane, and in the group the
  lane was in, if any.
- **Move a lane to a group** with the group button in the lane's toolbar: it opens
  a menu of the board's groups and **No group**, with the lane's own checked. The
  lane goes to the right end of the lanes there, with its nodes.

## Editing groups

Groups are edited on the drawing too, by their names, with the same keys.

- **Add** a group with the add-group tool (a dashed frame with a small **+**),
  under the add-lane tool. An empty frame, in no group, appears with a name input
  open. As with a new node, Enter or leaving the input adds the group, and Escape,
  or an empty name, drops it.
- **Select** a group by clicking its name; the rest of the frame is empty space.
  The frame is marked, and a toolbar appears by the name with the add-lane icon
  (Add a lane inside), the group button (Group), the discussion icon
  (Discussions) and **×** (Remove). Selecting a group clears a selected node,
  arrow or lane, and the other way round.
  Pointing at the name marks the frame at once, as lightly as a selected one;
  pointing at the rest of the frame marks nothing. A group being added, or the
  one whose comments are open, keeps its own mark.
- **Rename** the selected group by a double-click on its name, or
  Enter; the input works as a node's name does.
- **Add a lane inside** adds one in the group, at the right end of its lanes. The
  add-lane tool adds one in no group.
- **Move a group into another**, or out of the one it is in, with the group
  button: it opens a menu of the board's groups and **No group**, with the one it
  is in checked. The group itself and those inside it are not in the menu, and
  there is no button when no other group is left. What is in the group goes with
  it.
- **Remove**, or Delete or Backspace on the selected group, removes it at once,
  without asking. What was directly in it stays on the board, in the group that
  was around it, or in none.

### Moving a node to a lane or a group

The button for what a node is in, in its toolbar, opens a menu of everything the
node can be in: the groups, those inside another indented under it, each followed
by its lanes; the lanes in no group; and **No lane or group**. An icon tells the
lanes and the groups apart, and the current one is checked. Choose with a click,
or with the arrow keys and Enter; Escape closes the menu. A node is in one of
them at a time, so choosing one takes it out of the other.

On a board with lanes only, the button is **Lane**, and its menu has the lanes and
**No lane**; with groups only, it is **Group**, with **No group**. A board with
neither has no such button.

Nodes, lanes and groups cannot be dragged.

## Undo and redo

Ctrl+Z (Cmd+Z on a Mac) undoes your last edit of the board shown, and
Ctrl+Shift+Z (Cmd+Shift+Z) or Ctrl+Y redoes it. A removed node comes back
with its name, its note, its lane or group and every arrow it took with it;
a renamed node, a changed note, a relabelled arrow or a retitled board gets
its old text back;
an added node, arrow, lane or group is removed again; a renamed or moved lane or
group gets its name and place back, a node moved to another lane or group goes back
to the one it was in, a removed lane comes back in its place with its nodes in it,
and a removed group comes back in its place among the groups beside it, with the
nodes, lanes and groups that were in it. What comes
back keeps the id it had, so the agent can still name it by the id it read
before. An undo or redo is written to the board file at once, like any other
edit, and a new edit clears what you could redo.

Only your own edits in the pane are undone, never the agent's. An undo
applies to the board as it is now: if the agent changed it in the meantime
so that the undo no longer fits — it removed the node you renamed, say — the
pane says why under the drawing, drops that edit from the history and keeps
the rest. An edit the pane cannot work out the undo of — removing a node
that took an arrow the agent had just added and the pane had not shown yet,
say — is still made, but it clears the history, undo and redo alike, so that
Ctrl+Z never skips it to undo the edit before. Each board has its own history of your last 100 edits while the
board pane stays open, so switching boards keeps it; closing the pane or
reloading the page starts with none. The keys act only while the drawing has the focus, not the comment drawer,
and never while you type in a field, where Ctrl+Z undoes your
typing instead.

## Commenting on the board

A discussion is a conversation between you and the agent about one
node, arrow, lane or group of a board, kept by Delta beside the board rather than in
the conversation, so the question stays attached to what it is about.

A node with discussions shows a small badge with a discussion icon at its top
right, and so do a lane and the frame of a group; an arrow shows it beside its label, or at its middle
when it has none. The badge's tooltip says how many comments there are, and
pointing at it marks what it belongs to, as pointing at that does. The
badge is filled in the accent colour when a discussion holds a reply from the
agent you have not read, and outlined in the accent colour when a discussion
awaits the agent's reply. Discussions you resolved count toward no badge: when
every discussion on an item is resolved, its badge goes away. New comments, the
agent's or those written in another window or in another session showing the
same board, appear while you watch, without a reload.

To read or write comments, click the node or the arrow, or the name of the lane or
the group. That selects it and opens a drawer at the bottom of the
board column, under the drawing — which stays in view — rather than over it,
since the drawing moves when the agent changes the board. If the drawer would
leave the node, the arrow, or the lane's or group's name out of view, the drawing moves just enough
to show it, also as the drawer grows, until you move the drawing yourself. Drag
the drawer's top edge to give it another height, to leave more room for the
drawing on a small screen, say: the board keeps that height whatever the drawer
is open on. Double-click the edge to have the drawer fit its comments again.
The badge of what the drawer is open on is filled in the colour of the text; one with no
discussion yet shows that badge while the drawer is open on it, so you can see
what you are writing about.

The drawer is always about what is selected. Clicking something else moves it
there, and clicking empty space closes it with the selection. A click leaves the keys
with the drawing, so Delete removes what you clicked; to write at once, click the
badge or the discussion icon in the toolbar instead, which puts the focus in the
input, or on the first discussion of a list. The badge is for the comments only:
pointing at it hides the toolbar, and after a click on it the toolbar stays away
until you click the item itself. A double-click on what is not selected yet does
the same as a click; on what is selected, it opens the name to edit, or the note
when you double-clicked that. What you have typed and not sent is kept until you
reload the page: for each discussion, and for a new discussion on each item.

When what the drawer is about leaves the board — the agent removes it, or you
undo its addition — the drawer closes, unless you have typed something there
and not sent it. Then it stays open under the name the item had, says that it
is no longer on the board, and keeps your text in view so you can copy it; it
has no send button, and Ctrl+Enter sends nothing. Close it when you are done,
as any other drawer: with its close button, Escape or a click on empty space; or
click something else. A discussion it shows then, or one left open when its item
has just left the board, says that the item is no longer on the board in place of
its comments.

The drawer names what it is about beside the discussion icon and shows either
the list of the discussions on it or one discussion, open. On an item with no
discussion yet it shows the input that starts one; on an item with one
discussion, that discussion; on an item with several, their list. Each row of
the list shows the start of the discussion's first comment, how many comments it
has and when the last one was written, with a dot in the accent colour when it
holds a reply from the agent you have not read; discussions that await the
agent's reply come first. Click a row to open its discussion. Discussions you
resolved (below) are left out of all of this: they are not in the list, and an
item with one discussion besides them opens that discussion.

An open discussion shows its comments oldest first, each marked as yours or the
agent's, and under them the input that replies in it. The agent's comments are
formatted from their Markdown, as its messages are in the conversation; yours
are shown as you typed them. Opening a discussion marks it read; the list marks
nothing read. When the item has more than one discussion, **All discussions**
beside the name goes back to the list. **New discussion**, in the list and in an
open discussion, shows the input that starts another discussion on the item, and
once its first comment is sent the drawer shows the new discussion; on an item
with one discussion, **Back to the discussion** goes from that input back to the
discussion. The input's send button or Ctrl+Enter (Cmd+Enter on a Mac) sends and
Enter starts a new line, as in the composer; what you send always goes to the
discussion that is open. While a comment is being sent, that discussion's input
shows it and takes nothing more, but you can move to another discussion, or to
**New discussion**, and write and send there meanwhile; what comes of each send
shows in its own discussion alone. If you leave the input of a new discussion
while its first comment is being sent, the drawer stays where you went, and keeps
what you type there. If a comment is refused, the drawer says why, and its text
goes back to its input, after what you have typed there since and a blank line.
While your last comment awaits the agent's reply, a
mark stands beside its time: a check once the agent was notified of it, or a
clock when this page cannot tell, as after a reload; point at the mark to read
what it says. When the agent could not be notified, the drawer says so, and why,
until you close the drawer or the agent replies in that discussion.
Escape, in the drawer or on the drawing, or its `×` button closes the drawer,
and so does a second click on the badge; each clears the selection too. The keys
you type in the drawer stay there: Ctrl+Z undoes your typing, not an edit of the
board, and Delete never removes what is selected on the drawing.

Once a discussion's question is answered, **Resolve**, beside the name of an
open discussion, puts it away: it is hidden, not deleted, and the drawer shows
what it shows first without it. The list ends in **Show N resolved**, which
lists the resolved discussions under it (**Hide resolved** folds them again);
when every discussion on the item is resolved, the drawer shows the input that
starts a discussion, with **Show N resolved** under it. A resolved discussion
opens as any other, to be read, but takes no reply: **Reopen** stands in place
of its input, and puts it back among the others. A resolved discussion does not
await the agent's reply. The agent sees resolved discussions only when it asks
for them ([`comments --all`](board-cli.md#comments-comment-discussion-reply)),
and cannot resolve or reopen one; when it replies in a resolved discussion, the
discussion is reopened, so its answer is never left where you do not look.
Resolving is kept by Delta with the discussion, so every session showing the
board sees it.

When you start a discussion or reply in one, Delta tells the agent at once, so
you do not have to send a message as well. It sends the session a one-line
notice naming the board ([its text](api/boards.md#telling-the-agent)), which
the conversation shows as a folded **board** line rather than as a message of
yours, through the same queue
a message from the composer takes: it goes to the conversation thread you
have open when you send the comment, so the notice and the agent's answer
appear where you are working; it waits while the agent is in a turn, and a
closed session is resumed to receive it.
Comments you write while that message is still waiting are announced by it,
not by another one, even from another conversation thread: the agent then
answers in the conversation thread of the first. The
message does not carry your comment; the agent reads the discussions and answers
in them.

If the message cannot be sent — the session cannot be resumed, say — your
comment is still kept, and Delta answers that the agent was not told, and
why ([Telling the agent](api/boards.md#telling-the-agent)). A Codex session
is never sent the message: its agent has no `delta-board` command, so it
cannot read board comments. Your comment is still kept, and the drawer says
why the agent was not notified. The agent's own comments are not announced.

Each comment the agent writes on a board appears in the conversation as a link
with the discussion icon and the start of the comment, under the command that
wrote it. Click it to open the board on what it is about, brought into view
with the comment's discussion open in the drawer, even when the item has
several, scrolled to that comment, which is marked in
the accent colour for about a second. If that is no longer on the
board, only the board opens.

## When the board changes

When the board changes, the pane lays it out afresh, so that the arrows are
routed anew for the board as it now is rather than worked around the change,
and lines the new picture up with the one before, so the drawing does not jump
as a whole. A board that did not change is laid out exactly as before. When
nodes move or change size, they glide to their new places while the arrows are
hidden, and the arrows reappear once the nodes arrive; a change that moves no
node keeps the arrows in view. With your system's reduced-motion setting on,
the nodes move without the animation.

The layout runs in the background, so the page stays responsive while a large
board is laid out. If laying out a change takes longer than three seconds, the
pane stops and keeps showing the picture before it, and tries again at the
next change; the browser console says which board it gave up on. A board shown
for the first time has no picture to keep, so the pane waits for its layout.

Once they are in place, the nodes and arrows the change added or changed —
a new or renamed node, a node with a new note or in another lane or group, a new arrow, or an arrow with a
new label or that now joins other nodes — are marked in the accent colour for
about three seconds, then the mark goes.
Only a change the agent made, or one made outside Delta, is marked: your own
edits in the pane are not.

A removed node or arrow — and the arrows a removed node took with it — is
first shown where it is, dashed and faded in the danger colour, while nothing
else moves. After about two seconds it fades away (with reduced motion it just
goes), and only then does the board close up the gap. While it is shown it
does not respond to the pointer. If a further change comes in the meantime,
what it removes is shown the same way for its own two seconds, and a node or
arrow that the change brings back is drawn as usual again, where it is.
Nothing is marked, and nothing is shown as removed, when you open, reload or
pick a board.

Delta remembers each board's layout across reloads, so the board you come back
to is the picture you left. It keeps the last layout of each board in its own
database, by the board's id, not in the board file: a renamed or moved board
keeps its layout, and every session showing the same board shares it. The
layout is this Delta's only — another machine, or a fresh installation, lays
the board out afresh. When the board changed while the page was closed, the
pane lays it out with the change and lines it up with the kept layout.

A change made outside Delta — your editor, `git checkout`, a pull — appears
within a few seconds while the pane is open, and when you come back to the
window. Delta does not watch your files; the pane checks the board it shows
and the list of the session's boards, so a board created, renamed or deleted
outside Delta shows in the tabs within the same few seconds. It does not look
in hidden directories, `node_modules` or `target`, so a board you put there
yourself is not listed; and in a very large working directory it stops
searching early, and the pane says that some boards may be missing. An unchanged
board, and an unchanged list, costs almost nothing to check: the server
answers that it has not changed and sends nothing back.
