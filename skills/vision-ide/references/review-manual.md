# The review manual

The user reviews a branch from this page alone, maybe tired, maybe days later. The manual
takes them by the hand: every command written out, only what is worth a human's eyes, and
nothing they would have to look up. Store it with `vi review <node>`, markdown on stdin.

**First do it yourself.** Run every command from a clean state, in the order you give. A
manual that fails at step 2 wastes the review. What you can check yourself (tests, types,
lint), check and report in one line: it isn't the user's to repeat.

What goes in, in this order:

1. **What changed for you:** two or three sentences in the user's words.
2. **Try it:** numbered, each with the full command (starting with `cd` into the branch's
   folder), what they should see, and how to stop it. Say which device, account or data they
   need, and give test data. Recommend the best setting ("on your phone, in the dark").
3. **Your taste:** the questions only they can answer, concretely: "Is the button too loud
   next to the title?", not "Does the design look good?".
4. **Worth reading:** at most five places in the code where a mistake would hurt (money, data
   loss, permissions, anything hard to undo): file and line, the lines themselves, and what to
   look for in plain words.
5. **What I checked:** one line per check, with its result. Anything that failed or that you
   could not check, plainly.
6. **When you are happy:** approve on this page. Then how to merge: the link to the pull
   request, or, without GitHub, the exact commands. Merging is theirs alone.

Leave out renamed files, formatting and tests that pass. The full list of changes stays one
click away in the pull request; without one, give the command that shows it.

A page or two. If it needs more, the branch is too large: say so, and split the next one.
