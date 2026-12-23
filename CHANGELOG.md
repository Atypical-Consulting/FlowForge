# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.10.0](https://github.com/Atypical-Consulting/FlowForge/compare/v1.9.0...v1.10.0) (2026-12-23)


### Features

* **branches:** only call disposable branches merged, and explain the colours ([560010c](https://github.com/Atypical-Consulting/FlowForge/commit/560010c0656a60b7d1ce3d80278bd843eac05f61))
* **clone:** a clone can be cancelled ([464ca88](https://github.com/Atypical-Consulting/FlowForge/commit/464ca88e19eecfa5bf9d9120c1fea3aad51e1bb3))
* **clone:** cancel a running clone ([dd245e5](https://github.com/Atypical-Consulting/FlowForge/commit/dd245e55343ea477e10f9d3dbbfe157baa39617b))
* **conflicts:** command to take one side of a conflict as it is ([7a76de3](https://github.com/Atypical-Consulting/FlowForge/commit/7a76de3008f05dc9fb713cc4aa9dff46ab173aa5))
* **github:** a remote whose host is a name from ~/.ssh/config is recognised ([e6f5744](https://github.com/Atypical-Consulting/FlowForge/commit/e6f5744784fb91efbf0673b615e51d7646b6beb8))
* **header:** say what there is to pull and push, and stop cutting names early ([ee19333](https://github.com/Atypical-Consulting/FlowForge/commit/ee193335bf0f9b72f4c04be13b18e2fa9bfc8dd8))
* **history:** keep the place behind an open commit, whatever loads meanwhile ([529f612](https://github.com/Atypical-Consulting/FlowForge/commit/529f612e91ef51e3c77d8497559538f78590c967))
* **history:** one commit table with a proper branch graph ([3df9fad](https://github.com/Atypical-Consulting/FlowForge/commit/3df9fadeb864696bc6dcd42b64514f5c62812e56))
* **history:** one commit table with a proper branch graph ([bbdf08d](https://github.com/Atypical-Consulting/FlowForge/commit/bbdf08dca5d66d362f9231d7b20e727f8a417e46))
* **history:** show the stashes in the graph, with apply, pop and drop ([178109b](https://github.com/Atypical-Consulting/FlowForge/commit/178109b00ab111ec8455260c729b81211106d67f))
* **insights:** a Retry button when the insights could not be loaded ([5ad850c](https://github.com/Atypical-Consulting/FlowForge/commit/5ad850c207f145f5615272bd4e1bafcb180e0c23))
* **settings:** choose not to load the pictures of the authors from gravatar.com ([a7c76f0](https://github.com/Atypical-Consulting/FlowForge/commit/a7c76f0404e3380e7de61bf33ea8497c08ece008))
* **ssh:** ask for the passphrase of a key on Windows ([9fcba31](https://github.com/Atypical-Consulting/FlowForge/commit/9fcba31dd5c1bbe82ee5a3a7188298b4290417ba))
* **staging:** choose, review and commit in the Changes view ([68a4746](https://github.com/Atypical-Consulting/FlowForge/commit/68a47461c2ae840a8f011b2a594b2b6210e1f23c))
* **staging:** say exactly what each Stage button takes, and always show it ([df3f507](https://github.com/Atypical-Consulting/FlowForge/commit/df3f50741937b09ec670c6115c7484ab01da64e9))
* **sync:** ask for the passphrase of an SSH key, or a user name and password, in the app ([ef61ff0](https://github.com/Atypical-Consulting/FlowForge/commit/ef61ff040fdaa42829772092452583789b16987f))
* **ui:** blades that keep their context, and lighter menus ([98beff4](https://github.com/Atypical-Consulting/FlowForge/commit/98beff4e2e84981ad8ce831c742d5a6f730b158d))
* **ui:** commit where you stage, one diff, a header that says what to do ([1bf14db](https://github.com/Atypical-Consulting/FlowForge/commit/1bf14dba0234b660d8a08ed3600d44cd189ce9b1))
* **ui:** keep the parent beside the open blade, and a readable trail ([ebe3d1e](https://github.com/Atypical-Consulting/FlowForge/commit/ebe3d1e3757d55b499e2de3a16547c969758bff7))
* **ui:** open a blade next to the one it comes from ([9cbbc8a](https://github.com/Atypical-Consulting/FlowForge/commit/9cbbc8a553880b59973ec6bb3eb60bdac29aaec3))
* **ui:** open one tool at a time, over what is being read ([ffcf7df](https://github.com/Atypical-Consulting/FlowForge/commit/ffcf7df9cc67b1bf173080785beefaad441bd24f))


### Bug Fixes

* **a11y:** "Mark Resolved" was out of reach of a screen reader in the list of conflicts ([f6c2ea8](https://github.com/Atypical-Consulting/FlowForge/commit/f6c2ea8a2d089238dd9d6df37d488328f0b7af5f))
* **a11y:** "Stage folder" was out of reach of a screen reader ([3d5eeef](https://github.com/Atypical-Consulting/FlowForge/commit/3d5eeefee07a29062fc92060c93d688ebc27ecc3))
* **a11y:** a dialog opened from the command palette left the keyboard nowhere ([62ea557](https://github.com/Atypical-Consulting/FlowForge/commit/62ea55713c0f787691707b2d530286f9aa3ca634))
* **a11y:** a screen reader could not find the "Stage hunk" buttons ([b55d051](https://github.com/Atypical-Consulting/FlowForge/commit/b55d0518238799c53531d27c8c43a43f7ac9496f))
* **a11y:** deleting a branch, tag or stash from the keyboard threw the focus out of the sidebar ([9f05319](https://github.com/Atypical-Consulting/FlowForge/commit/9f05319a0dae1ff7aa6a179fd3aca4209abbc999))
* **a11y:** five placeholders kept pulsing with reduced motion ([7d2ad3d](https://github.com/Atypical-Consulting/FlowForge/commit/7d2ad3d00bc623e6912c11f75d1803d5f8208e3b))
* **a11y:** lane names of the gitflow diagram were too faint to read ([34f2c04](https://github.com/Atypical-Consulting/FlowForge/commit/34f2c0452cd975b2fa3713c10a86c6e177d5abac))
* **a11y:** panel handles and a menu had no name, and settings tabs pointed at panels that are not there ([859db51](https://github.com/Atypical-Consulting/FlowForge/commit/859db5103f32b2434c1e13240368be2515aef340))
* **a11y:** reach every action of a row with a screen reader ([2f73431](https://github.com/Atypical-Consulting/FlowForge/commit/2f73431aebe9b45d39444c0377d23c917d2b3b93))
* **a11y:** Retry at the end of a GitHub list left the keyboard nowhere ([d8dc01a](https://github.com/Atypical-Consulting/FlowForge/commit/d8dc01a6f9746daac4ee9f55d27d82895702e3a7))
* **a11y:** seven error messages were not announced to screen readers ([f1953cb](https://github.com/Atypical-Consulting/FlowForge/commit/f1953cbadd9acd8fe13788b1c98aba2971b1be97))
* **a11y:** staging a hunk or resolving a file left the keyboard nowhere ([a42947a](https://github.com/Atypical-Consulting/FlowForge/commit/a42947afd129462876bcb2fdd0419a4746c88be8))
* **a11y:** starting or cancelling a push, pull or fetch left the keyboard nowhere ([714f2ed](https://github.com/Atypical-Consulting/FlowForge/commit/714f2ed9247f4ee026667920a7784074e874aa2d))
* **a11y:** the arrow keys of the toolbar jumped to a button far from the focused one ([e37aed6](https://github.com/Atypical-Consulting/FlowForge/commit/e37aed6ea4b20f1c93af3a995ebb6c703f36b295))
* **a11y:** the arrow keys said nothing in the menus and the branch, repository and template lists ([144e8b1](https://github.com/Atypical-Consulting/FlowForge/commit/144e8b170a9bf661fb68eb5e43ae7120f6eecdb7))
* **a11y:** the checkboxes of a task list had no name ([ba67b78](https://github.com/Atypical-Consulting/FlowForge/commit/ba67b78c9cf84e4a95245ca5f0fa0d102b332ee9))
* **a11y:** the current branch and the chosen file view were shown by an icon or a colour only ([fd7db0f](https://github.com/Atypical-Consulting/FlowForge/commit/fd7db0f12ddffdd0dc77f99b6b1ca0f903b2e878))
* **a11y:** the edge of fields, and a switch that is off, could hardly be seen ([5fe178d](https://github.com/Atypical-Consulting/FlowForge/commit/5fe178d2617e4839d11bbd726374e2311618af2b))
* **a11y:** the focus could not be seen on blue buttons on Windows, nor on the clone folder ([0794f17](https://github.com/Atypical-Consulting/FlowForge/commit/0794f17a27e62445724579a3aa5adcc0e5594d9b))
* **a11y:** the focus ring of fields and lists was too faint to follow ([ccb8dcc](https://github.com/Atypical-Consulting/FlowForge/commit/ccb8dcc8c609dcc419760412d67e23a9f572c825))
* **a11y:** the focus was lost after a dialog opened from a context menu ([258b2d3](https://github.com/Atypical-Consulting/FlowForge/commit/258b2d381d7454fcbcd02366830986be5b4cea4f))
* **a11y:** the outcome of a merge was not announced and left the keyboard nowhere ([8b9d4c6](https://github.com/Atypical-Consulting/FlowForge/commit/8b9d4c6cb5079d935c243aab9f8d73b0f91f09e7))
* **a11y:** the switch of an extension was out of reach of a screen reader ([46bfe9c](https://github.com/Atypical-Consulting/FlowForge/commit/46bfe9ccc19f5da2f65586080be7abbce6943e2f))
* **a11y:** with a screen reader, opening a recent repository pinned it instead ([57f7edf](https://github.com/Atypical-Consulting/FlowForge/commit/57f7edf763c16ebfc48e0a8270ea0b7e400d0035))
* **app:** the app did not start when the home folder cannot be written ([b0a1817](https://github.com/Atypical-Consulting/FlowForge/commit/b0a181783852fc82412b581495fb421c307c13a4))
* **blades:** drop the dead 'Go back' of a crashed root view ([5a18c8c](https://github.com/Atypical-Consulting/FlowForge/commit/5a18c8c0d4b6b8291bcf2955b7038bea8295f38f))
* **blades:** Retry on a crashed view reads its data again ([9981eef](https://github.com/Atypical-Consulting/FlowForge/commit/9981eef41a79411f79d4aebe59572b758b077241))
* **branches:** a failed clean-up showed raw JSON ([8e87092](https://github.com/Atypical-Consulting/FlowForge/commit/8e87092db62e744a53d9cbb51c085b7b2a9cdbab))
* **branches:** colour branches by the repository's own Gitflow names ([ef0cc9d](https://github.com/Atypical-Consulting/FlowForge/commit/ef0cc9da1f3080a8ceab6fafe3c32a539227210b))
* **branches:** deleting a branch just merged warned of unmerged commits ([f5a8445](https://github.com/Atypical-Consulting/FlowForge/commit/f5a8445278b9af79a065df4ef2276c7fdbd4d487))
* **branches:** keep the branch icon at its size beside a long branch name ([310aaae](https://github.com/Atypical-Consulting/FlowForge/commit/310aaaecddde2db30fb6d097eab750efd3c16cb9))
* **branches:** keep the current view open when Escape closes the branch switcher ([ed9ff85](https://github.com/Atypical-Consulting/FlowForge/commit/ed9ff85883acc9d488155dac17b1dfb094534433))
* **branches:** no branch could be pinned once five pinned branches were deleted ([1ff600f](https://github.com/Atypical-Consulting/FlowForge/commit/1ff600f646ddf1f623fa564773518467c17d67f6))
* **branches:** protect the configured Gitflow branches from bulk deletion ([c76ee5a](https://github.com/Atypical-Consulting/FlowForge/commit/c76ee5ac07baa3f79646c2b4d7de43c2b8735117))
* **branches:** recent branches listed a wrong name when the remote's name has a slash ([8c17c2e](https://github.com/Atypical-Consulting/FlowForge/commit/8c17c2eb92cca1497396d278266dfde9e6feac7a))
* **branches:** say why 'Stash and Switch' failed and where the changes went ([f206f95](https://github.com/Atypical-Consulting/FlowForge/commit/f206f957b3a22db5c256074462c3d388f65c2658))
* **branches:** show the whole Recent tab in a narrow sidebar ([67c463f](https://github.com/Atypical-Consulting/FlowForge/commit/67c463fcdd074b2b8a82b5ae8c3c426bcda54599))
* **branches:** switching branch or fast-forwarding ran no post-checkout or post-merge hook ([efa0247](https://github.com/Atypical-Consulting/FlowForge/commit/efa0247ce0768463532d19385cce54bd742d9706))
* **branches:** switching wrote LFS pointers, filled in sparse checkouts and deleted submodules ([c7007fe](https://github.com/Atypical-Consulting/FlowForge/commit/c7007fe587a684725702a28bc28ede250fa4d3b8))
* **branches:** the branch list and branch health took seconds in a large repository ([9d19107](https://github.com/Atypical-Consulting/FlowForge/commit/9d19107e2cccf31a3e1f6153e32ab88bd33d859b))
* **branches:** the branch menu of the toolbar ran off the edge of a small window ([234af3f](https://github.com/Atypical-Consulting/FlowForge/commit/234af3f23c771a7ff1b1d70c2f0b30da505eb401))
* **branches:** the list moved under the pointer after a refused switch ([ac39fe9](https://github.com/Atypical-Consulting/FlowForge/commit/ac39fe9b912d22ea4d5982c17a61343a44eb15c9))
* **browse:** an uncommitted link to a folder could not be opened ([a2aac73](https://github.com/Atypical-Consulting/FlowForge/commit/a2aac734b6723ffe4e570224f36e32d027baf3c7))
* **browse:** files such as .env or .gitignore were missing until committed ([ed82c1a](https://github.com/Atypical-Consulting/FlowForge/commit/ed82c1a51b8c854eed493cad467d344b5ae1ee36))
* **build:** align the Tauri npm packages with the Rust crates ([4d6906d](https://github.com/Atypical-Consulting/FlowForge/commit/4d6906dd0c3f3e950ea7b6dc70c74b7481ce6bf7))
* **build:** align the Tauri npm packages with the Rust crates ([9d02c10](https://github.com/Atypical-Consulting/FlowForge/commit/9d02c103aaf199cce8aac7ceec2513d3d20c2959))
* **changelog:** a repository without commits showed "Could not resolve reference: HEAD" ([e26cd1f](https://github.com/Atypical-Consulting/FlowForge/commit/e26cd1f012999db7da051d4a928bb320106c112d))
* **changelog:** drop a changelog that arrives after switching repository ([0c17a3e](https://github.com/Atypical-Consulting/FlowForge/commit/0c17a3e5809a95d7d8d2845a9f838ffd3f369367))
* **changelog:** no more runs of blank lines between the entries ([1be784b](https://github.com/Atypical-Consulting/FlowForge/commit/1be784b473329a02ffbd67403156dac0a2c77042))
* **checkout:** a partial clone froze the app when its server stopped answering ([943d8c0](https://github.com/Atypical-Consulting/FlowForge/commit/943d8c06560ecd24943642ec3c41257dddb252d4))
* **checkout:** behind a password, switching or merging failed and deleted files ([ab5175c](https://github.com/Atypical-Consulting/FlowForge/commit/ab5175cd481932e0682b7687a79deee941b24bcb))
* **ci:** the release PR failed the lint ([933569b](https://github.com/Atypical-Consulting/FlowForge/commit/933569b4edb1a1b55c6bc876258384e7ce14f5b8))
* **ci:** the release PR failed the lint ([cfb860f](https://github.com/Atypical-Consulting/FlowForge/commit/cfb860f65308013ba37eddc9bb7e7753ac393b9b))
* **clipboard:** a refused copy said "Copied!" or nothing ([ceee7e3](https://github.com/Atypical-Consulting/FlowForge/commit/ceee7e3326371d5b19ec695d1098e7c05bf0642e))
* **clone:** a clone could not be opened when git prefers the reftable format ([b924b92](https://github.com/Atypical-Consulting/FlowForge/commit/b924b922c4490bbb24b77280b60cb6b2be147d4d))
* **clone:** a clone had LFS pointers instead of files, and could not be cancelled while writing them ([9dc9b9b](https://github.com/Atypical-Consulting/FlowForge/commit/9dc9b9b92593da624d910b20ef9b29fccd147c83))
* **clone:** Cancel was disabled while the files of a clone were written ([fc75449](https://github.com/Atypical-Consulting/FlowForge/commit/fc754498896edf11ca1260ae3ccdadac718ad1b5))
* **clone:** say why a clone could not be opened ([166f987](https://github.com/Atypical-Consulting/FlowForge/commit/166f9875f18f412f18f610ba37877624759636df))
* **clone:** the address of a network folder of Windows was refused ([bec942f](https://github.com/Atypical-Consulting/FlowForge/commit/bec942f37c9a096e877f311c4b2899d16db5760d))
* **clone:** the address of an SSH alias could not be typed ([aadd1e3](https://github.com/Atypical-Consulting/FlowForge/commit/aadd1e315ff80ba981b06708b04defa52792e8cf))
* **clone:** the failure of the first attempt stayed on screen while trying again ([9241680](https://github.com/Atypical-Consulting/FlowForge/commit/9241680c8822beb5549755b2daec0752e6302b56))
* **commit:** a status that failed to load read "No staged changes to commit" ([778f61c](https://github.com/Atypical-Consulting/FlowForge/commit/778f61c4d12234b0127879978bba66226e6054ea))
* **commit:** Amend stayed ticked after switching branches ([349c8ca](https://github.com/Atypical-Consulting/FlowForge/commit/349c8ca2f87e2c1df447a10bd910a4e2dc0a0e45))
* **commit:** amending a commit whose message is not UTF-8 started from an empty message ([96d4097](https://github.com/Atypical-Consulting/FlowForge/commit/96d40971af96af3a6cd3b474e5ff63c33d09a350))
* **commit:** amending or picking a commit in another encoding garbled its author or message ([9559132](https://github.com/Atypical-Consulting/FlowForge/commit/9559132852fb5f9f4b82bca6ba7139aa3495a807))
* **commit:** committing during `git rebase --apply` or `git am` took over the author ([40d0c1a](https://github.com/Atypical-Consulting/FlowForge/commit/40d0c1a606674982af750a7daae189576da1e5e4))
* **commit:** concluding a `git merge --autostash` in the app dropped the edits git had put aside ([6aca52a](https://github.com/Atypical-Consulting/FlowForge/commit/6aca52afe2136d87e04e94d7def086f6f957eaba))
* **commit:** git kept offering a squash message that the app had already used ([011e7b2](https://github.com/Atypical-Consulting/FlowForge/commit/011e7b281e5bab6a6badc2754136d86f9ede8426))
* **commit:** hooks and commit signing were silently skipped ([330508a](https://github.com/Atypical-Consulting/FlowForge/commit/330508ab230d7da1df70974a50a3c0caed65a5fd))
* **commit:** keep the draft message of a repository while visiting another ([2d8a0ec](https://github.com/Atypical-Consulting/FlowForge/commit/2d8a0ecd409d3fbe86f8bc60d2e3a66b5229f8b2))
* **commit:** leave amend when a commit arrives from outside ([dd9fd1e](https://github.com/Atypical-Consulting/FlowForge/commit/dd9fd1e9ef0cb584cf4aaed3ff8b4baddae6983d))
* **commit:** one unreadable file prevented the suggestion of a commit type and scope ([4e84942](https://github.com/Atypical-Consulting/FlowForge/commit/4e84942800663b97e3441c69aff679de9b2fa4a0))
* **commit:** resolving a rebase conflict in the app replaced the commit's author ([be145f0](https://github.com/Atypical-Consulting/FlowForge/commit/be145f0fb6ecee81454a3391bcb550c845c92d96))
* **commit:** the amend question no longer says that it cannot be undone ([b9f47cf](https://github.com/Atypical-Consulting/FlowForge/commit/b9f47cfacd7ba2045d6e3f5b0e79590e9e14e2bb))
* **commit:** the keyboard was nowhere after a commit ([630ac11](https://github.com/Atypical-Consulting/FlowForge/commit/630ac119b95dbe55efa11ad52cc39e01b04933f3))
* **commit:** ticking Amend said nothing when the last commit could not be read ([ff3a168](https://github.com/Atypical-Consulting/FlowForge/commit/ff3a168ef4b4d08f203f7421bded1da3a745ea15))
* **conflicts:** a conflict on a submodule could not be opened or resolved ([18491c5](https://github.com/Atypical-Consulting/FlowForge/commit/18491c5d01e33d78d5de490154fd8a7624549902))
* **conflicts:** a list of conflicts that failed to load read "No merge conflicts detected" ([2175589](https://github.com/Atypical-Consulting/FlowForge/commit/2175589176aa0730bbd0e6ac4ca89f616f427492))
* **conflicts:** a resolution could be written into the repository opened meanwhile ([a4e9940](https://github.com/Atypical-Consulting/FlowForge/commit/a4e99405b9777aa7325300675828f8d6cd537844))
* **conflicts:** a resolved Git LFS file was written to disk as its pointer ([e7933ee](https://github.com/Atypical-Consulting/FlowForge/commit/e7933eee09818191283b7f679e8503b085d24cfc))
* **conflicts:** finish conflicts on binary, deleted and renamed files in the app ([c454537](https://github.com/Atypical-Consulting/FlowForge/commit/c45453735c8bb72cfb34ef6320cf238f5e98494a))
* **conflicts:** show every conflict of a file again after combining the hunts ([8bb7e51](https://github.com/Atypical-Consulting/FlowForge/commit/8bb7e515e855fbbdc20ec09fbfc1ff393227bd99))
* **conflicts:** stop titling the conflict view with a file that is no longer shown ([a1b734f](https://github.com/Atypical-Consulting/FlowForge/commit/a1b734fbaac82fa3bcfe3f308f9383386ad81bd5))
* **conflicts:** the keyboard could not get out of the result editor ([9a9dc65](https://github.com/Atypical-Consulting/FlowForge/commit/9a9dc659c5f00e62d894d486f52b736fc1897d54))
* **conflicts:** the result editor is usable in a low window ([dbb118b](https://github.com/Atypical-Consulting/FlowForge/commit/dbb118b7845c89a785e0ebdb7b1be7318c836028))
* **conventional-commits:** a late answer about an earlier message or repository was kept ([89d46af](https://github.com/Atypical-Consulting/FlowForge/commit/89d46afcdc2edcd622a5b9bb04f38e7ea471b8f5))
* **conventional-commits:** a message whose form is closed was lost with the repository ([89adfa5](https://github.com/Atypical-Consulting/FlowForge/commit/89adfa52a5ddd7c83ae90f6d1e9be0a44dda1d14))
* **conventional-commits:** a slow commit erased the next message or closed another panel ([fb9e4a8](https://github.com/Atypical-Consulting/FlowForge/commit/fb9e4a839601542e4c6cdaa7dd94c9051f90b596))
* **conventional-commits:** Amend could overwrite the draft or outlive the branch it was for ([0f0ae67](https://github.com/Atypical-Consulting/FlowForge/commit/0f0ae671d48b37c29f2ea210a7f763f3621fe166))
* **conventional-commits:** name the form fields for screen readers ([457815a](https://github.com/Atypical-Consulting/FlowForge/commit/457815aa79f2d8f29a1ff0b452fa1481a382ddb9))
* **conventional-commits:** stop adding a scope or a type to a message already written ([cdaf385](https://github.com/Atypical-Consulting/FlowForge/commit/cdaf385df6c8b111432fd82a564d6fd079d98e4d))
* **conventional-commits:** stop asking to discard a draft that is kept ([1750e70](https://github.com/Atypical-Consulting/FlowForge/commit/1750e7077c133cddf76934f66e6f9e3eb68c2bc0))
* **core:** ask before leaving a repository with unsaved input ([0190dc7](https://github.com/Atypical-Consulting/FlowForge/commit/0190dc7452a2c66fd40a63250ac49196a700107b))
* **core:** ignore a late undo or gitflow reply of the previous repository ([50b6d9e](https://github.com/Atypical-Consulting/FlowForge/commit/50b6d9e977d142ebd27111dff4c6b8612a43e597))
* **core:** offer a reload when the app itself crashes ([c5492f8](https://github.com/Atypical-Consulting/FlowForge/commit/c5492f8dcbc88a2ed2fd06dd65925289a6f2e12a))
* **core:** refresh open files and diffs when the repository changes ([1cb7719](https://github.com/Atypical-Consulting/FlowForge/commit/1cb77192307a763a0d995741ded28eecfc6fc812))
* **core:** the branch shown stayed the old one when another copy took the place of the folder ([7cc059e](https://github.com/Atypical-Consulting/FlowForge/commit/7cc059eb3b9397c55f4b464aacb38fafd744dee3))
* **deps:** update rust crate git2 to 0.22 [security] ([19a8efe](https://github.com/Atypical-Consulting/FlowForge/commit/19a8efe67ea22755fdacbeb2e305eccba75513f0))
* **dialogs:** a folder dialog that could not open said nothing ([1bcccd5](https://github.com/Atypical-Consulting/FlowForge/commit/1bcccd545b01fb37c689abd22cca4062da5b7566))
* **diff:** a changed file with megabytes on one line froze the window ([7cb806f](https://github.com/Atypical-Consulting/FlowForge/commit/7cb806f19296f113a3f9380d33219a7f29784fa0))
* **diff:** a click on Stage hunk could be lost, and Escape did not restore the diff ([5ca733a](https://github.com/Atypical-Consulting/FlowForge/commit/5ca733afe6c8c678a551ffa508c497a8b8396207))
* **diff:** a file renamed in a commit was shown as entirely new ([a123c65](https://github.com/Atypical-Consulting/FlowForge/commit/a123c6555b5a64d11e364b7f1ff482fa35bab695))
* **diff:** a submodule in conflict showed "Is a directory" instead of its commit ([be67a07](https://github.com/Atypical-Consulting/FlowForge/commit/be67a074a0b20d8f0ca81ffe8c2458e3bb6f1cb0))
* **diff:** clicking Stage Hunk twice could stage the next hunk as well ([12117be](https://github.com/Atypical-Consulting/FlowForge/commit/12117bea4eabfa260a95df77985c72838f431962))
* **diff:** closing a diff while it was computed raised an editor error ([3ade970](https://github.com/Atypical-Consulting/FlowForge/commit/3ade9701b9d5008df78c05eefeef869c91678d32))
* **diff:** files of the same name looked the same in the list of a commit ([78cb1ed](https://github.com/Atypical-Consulting/FlowForge/commit/78cb1edcdca2d08837e6f991a73fa2f271af248d))
* **diff:** files with a Git filter or another encoding were compared with the raw file on disk ([197d21f](https://github.com/Atypical-Consulting/FlowForge/commit/197d21fdc687b8e11c68dcd2782e388949a50e45))
* **diff:** lines could not be picked for staging without a mouse ([339f513](https://github.com/Atypical-Consulting/FlowForge/commit/339f51364b3f83d1ff4b0302ba91e798fe9beb9f))
* **diff:** stay on the Diff or Preview tab when it is clicked again ([90d815f](https://github.com/Atypical-Consulting/FlowForge/commit/90d815fdd44ffc41a6f50583928c0a2b1038ee08))
* **diff:** stop the editor error when a diff closes while it is still opening ([e61f6d2](https://github.com/Atypical-Consulting/FlowForge/commit/e61f6d2a0bccd912917bd287a9af10b67f8a3d75))
* **diff:** the buttons to stage a hunk or a line vanished without a word on an error ([4c02621](https://github.com/Atypical-Consulting/FlowForge/commit/4c0262182b6f02ae46e5ca24524ffc1a5c6fd1ca))
* **diff:** the files of a commit that turns a file into a folder were missing from its tree ([15da499](https://github.com/Atypical-Consulting/FlowForge/commit/15da499a4711bbb8a6f84256c5b746274bc22f8d))
* **docs:** describe the GitHub permissions and pull request view as they are ([25bb0b0](https://github.com/Atypical-Consulting/FlowForge/commit/25bb0b040c887f40cd243846f2edb59ae0b3b71b))
* **docs:** stop promising that extensions of a repository run ([88bd026](https://github.com/Atypical-Consulting/FlowForge/commit/88bd0267d65c4c9635515822b1033b5958f8d771))
* **errors:** a diff, folder or git configuration that failed to load did not say why ([e8984db](https://github.com/Atypical-Consulting/FlowForge/commit/e8984dbae545272ada48278c954299735d265297))
* **extensions:** a manifest with a byte order mark was refused with a parser error ([b380566](https://github.com/Atypical-Consulting/FlowForge/commit/b380566c1bd626bb247e6391ed812789d764ff97))
* **extensions:** explain an unreadable manifest instead of an empty dialog ([33e1408](https://github.com/Atypical-Consulting/FlowForge/commit/33e14087159adf456cb604880d14699e040684f2))
* **extensions:** fetch an extension from a private repository ([7354b73](https://github.com/Atypical-Consulting/FlowForge/commit/7354b739e0f90cd12a8be8187a779c284afcebbf))
* **extensions:** onDidNavigate missed two panels opened or closed in a row ([78ca4a8](https://github.com/Atypical-Consulting/FlowForge/commit/78ca4a88ca1d035b545bc04f30e2d280b665b9a9))
* **extensions:** panels missed an operation that followed another closely ([6c53baa](https://github.com/Atypical-Consulting/FlowForge/commit/6c53baa2539087ca47457a5bb5b64c10af5a368b))
* **extensions:** say that a repository's extensions do not run ([f81369b](https://github.com/Atypical-Consulting/FlowForge/commit/f81369b50fa90095025fdbb0f4fbb53560e90847))
* **extensions:** stop offering to install extensions that never run ([d34ecfd](https://github.com/Atypical-Consulting/FlowForge/commit/d34ecfd989395dbe925d2df1ae669dd6e0d2c68f))
* **extensions:** the list could show the extensions of the previous repository ([f25f92e](https://github.com/Atypical-Consulting/FlowForge/commit/f25f92e5c53486ecf88af7e40319dad88306d00b))
* **extensions:** two extensions fetched at the same moment could share a folder ([0b631fb](https://github.com/Atypical-Consulting/FlowForge/commit/0b631fbcbd92dcc3eb78f97fb701ccb22a412938))
* fifth wave of the bug hunt, git and network ([d371532](https://github.com/Atypical-Consulting/FlowForge/commit/d3715321c54f7af6951568263d100ef14bbf849f))
* fifth wave of the bug hunt, interface ([99bfd2c](https://github.com/Atypical-Consulting/FlowForge/commit/99bfd2c6c6023a365ecabaca355546f8b4e488f9))
* first wave of the bug hunt ([97a390b](https://github.com/Atypical-Consulting/FlowForge/commit/97a390b71b6bd9faeddb2f75b74cedd000461830))
* fourth wave of the bug hunt, interface ([177c5f2](https://github.com/Atypical-Consulting/FlowForge/commit/177c5f247208ebac3a73a37b87a020418bbab7f2))
* fourth wave of the bug hunt, network and repositories ([7339ab9](https://github.com/Atypical-Consulting/FlowForge/commit/7339ab9c890c7eb8ba45ff355c89d18f5ee24b5f))
* **git:** a file open in another program was called a local change ([c7a9fdd](https://github.com/Atypical-Consulting/FlowForge/commit/c7a9fdd089255099f411186f5a64f67b08ca5760))
* **git:** cancelling flashed a console window on Windows ([bd87778](https://github.com/Atypical-Consulting/FlowForge/commit/bd87778b086e4e510a0c6c4398fcf6ebda22af7f))
* **gitflow:** a click during a refresh was lost, the buttons being disabled for a moment ([534c618](https://github.com/Atypical-Consulting/FlowForge/commit/534c618200fe039b899e2dac98db23693fa02549))
* **gitflow:** a failure was shown in the repository opened next ([5b8ce2b](https://github.com/Atypical-Consulting/FlowForge/commit/5b8ce2b16d14ccfe5f8219cf854f41dc44b5b601))
* **gitflow:** a release or hotfix could start for a version that already had its tag ([857abcc](https://github.com/Atypical-Consulting/FlowForge/commit/857abcc3f01fc40783720746bf34630ef59d42ee))
* **gitflow:** a release was refused for a conflict that git settles by itself ([8fa9e69](https://github.com/Atypical-Consulting/FlowForge/commit/8fa9e6965036c283de8868bf193bba47252de93a))
* **gitflow:** a strip under the dialogs of a flow stayed lit, and could be clicked ([a43f7bd](https://github.com/Atypical-Consulting/FlowForge/commit/a43f7bde1c5a2f8b2b69336aa0d9277355857520))
* **gitflow:** explain why Gitflow could not be set up or read ([ca542c7](https://github.com/Atypical-Consulting/FlowForge/commit/ca542c7d50d54c546510dba4c7b19496e5566f58))
* **gitflow:** setting up Gitflow in a clone started an empty develop beside the one of the remote ([88af570](https://github.com/Atypical-Consulting/FlowForge/commit/88af57019f461b54a09b0e8421fd64242f194583))
* **gitflow:** starting a flow discarded staged-only work and dropped a pending merge ([229ab09](https://github.com/Atypical-Consulting/FlowForge/commit/229ab09a15bd0802cb43da3333bf3ee1f2f45be4))
* **gitflow:** the panel did not say why its status failed to load ([08e81c7](https://github.com/Atypical-Consulting/FlowForge/commit/08e81c772e11daafd907941234b2076c4a651aeb))
* **git:** git in a terminal or a shell prompt made staging and committing fail ([44acd3e](https://github.com/Atypical-Consulting/FlowForge/commit/44acd3e46c824bbe5039b5dcf2d3ca309a59496d))
* **github:** a branch change replaced the pull request text typed by hand ([26b1bb3](https://github.com/Atypical-Consulting/FlowForge/commit/26b1bb3fc15fe64cd4e9bc5cb3e14b69db16c44f))
* **github:** a connection that broke off halfway ended the sign-in and read as a parser error ([5d9829e](https://github.com/Atypical-Consulting/FlowForge/commit/5d9829e46c8539a9e38aef9449077a007f705b00))
* **github:** a merge that failed offline closed the dialog and lost its message ([6f27e20](https://github.com/Atypical-Consulting/FlowForge/commit/6f27e20574bb3baaa4a54a922b884e4e624d4ab2))
* **github:** a pull request had no description and the wrong base when no remote is called origin ([3baabbc](https://github.com/Atypical-Consulting/FlowForge/commit/3baabbccb97b01e788d240ecb95c0d522f8ddca4))
* **github:** a pull request with one commit said "1 files 1 commits" ([7c01d08](https://github.com/Atypical-Consulting/FlowForge/commit/7c01d08403f78c2212c9c5ab82bb990e79540fb2))
* **github:** a sign-in without a keyring failed only once it was approved ([15a7a99](https://github.com/Atypical-Consulting/FlowForge/commit/15a7a99e200ed8d3840466cb29538a821e137e28))
* **github:** creating a pull request from a fork failed ([e0e3696](https://github.com/Atypical-Consulting/FlowForge/commit/e0e36962f8a3dac9d6e2645a515baf9c1d450bd0))
* **github:** keep the remaining API requests up to date ([9fab559](https://github.com/Atypical-Consulting/FlowForge/commit/9fab559d9b8a5df904625287b5200e1c4205e846))
* **github:** labels were cut off and ages split in two in a narrow list ([9a0c8f1](https://github.com/Atypical-Consulting/FlowForge/commit/9a0c8f120437d92b0643e83a20955854e2382f10))
* **github:** nothing could be asked through a SOCKS proxy ([a5f193d](https://github.com/Atypical-Consulting/FlowForge/commit/a5f193d61236196141f03fdf766ca03c2a227f18))
* **github:** notice a GitHub remote added while the repository is open ([53e4b77](https://github.com/Atypical-Consulting/FlowForge/commit/53e4b77afdfe7fd57111e72425c09a5d90401a17))
* **github:** on macOS, GitHub, NuGet and gitignore requests ignored the proxy set in the shell profile ([74fbdef](https://github.com/Atypical-Consulting/FlowForge/commit/74fbdef82ea1677668930073e789208e6792144a))
* **github:** refuse a pull request from a detached commit ([2c3ffd2](https://github.com/Atypical-Consulting/FlowForge/commit/2c3ffd29cd1f4295d9f5b009f0a02af4e8b57bdf))
* **github:** say why the pull request form could not be prepared ([0d448f0](https://github.com/Atypical-Consulting/FlowForge/commit/0d448f021ea29834229f8a9b2f28bfe5553e210b))
* **github:** sign-in was lost when the network failed just after the user agreed ([688cc0a](https://github.com/Atypical-Consulting/FlowForge/commit/688cc0a7e7db35f4a85952282b382f645d6952e2))
* **github:** signing in again discarded the pull request being written ([5be265b](https://github.com/Atypical-Consulting/FlowForge/commit/5be265bbefdd861c5e4e3144d5f765840ede358d))
* **github:** signing out or a revoked token sent thousands of requests to GitHub ([e5e18c6](https://github.com/Atypical-Consulting/FlowForge/commit/e5e18c66075d540e4a23314bba5d910de057fdf3))
* **git:** staging a file while a stash, branch switch or gitflow step ran could be lost ([e34897f](https://github.com/Atypical-Consulting/FlowForge/commit/e34897f674c2a7d66796f62419fa736eef3f3edd))
* **graph:** the graph colored feature- and development branches differently from the branch list ([2412d6b](https://github.com/Atypical-Consulting/FlowForge/commit/2412d6b29e66887e7aa7f8b8f12f770acba1d163))
* **header:** name the right branch when a remote has a slash, and report a failed dialog ([7ca8dce](https://github.com/Atypical-Consulting/FlowForge/commit/7ca8dcec08d85164bfe0aa58e1a00a25dffca4b1))
* **header:** the name of the branch was cut to a letter in a 800 px window ([7c7c730](https://github.com/Atypical-Consulting/FlowForge/commit/7c7c730a0210d7bb5107340aff0848e4d047181c))
* **history:** a branch of a remote with a slash in its name was remembered under a wrong name ([0a8a0ea](https://github.com/Atypical-Consulting/FlowForge/commit/0a8a0ea836a322ce7e9b9b25994eff39cd1eb19f))
* **history:** a click was lost when a new commit moved the rows under it ([1e911fd](https://github.com/Atypical-Consulting/FlowForge/commit/1e911fda6078ee2daa5e8bbaf0942406468191c4))
* **history:** a commit stayed "just now" for hours ([7dc6449](https://github.com/Atypical-Consulting/FlowForge/commit/7dc6449f04c5475017d96cfbc7567697e9505c55))
* **history:** a failed refresh or next page replaced every commit on screen with an error ([6c5c62e](https://github.com/Atypical-Consulting/FlowForge/commit/6c5c62e4784bf1e0f51356721f521b0e35616ebf))
* **history:** a file replaced by a link was listed twice, with wrong line counts ([2a06d33](https://github.com/Atypical-Consulting/FlowForge/commit/2a06d33d29f462525379d3134aabd228b1408f6a))
* **history:** commits in Shift_JIS or another declared encoding were shown garbled ([018ddee](https://github.com/Atypical-Consulting/FlowForge/commit/018ddee1ae3353262f71cb464f66c8937444ecb5))
* **history:** commits of a partial clone could not be shown ([ab6df6f](https://github.com/Atypical-Consulting/FlowForge/commit/ab6df6f26041b5da2389b5d041733cebe712f3f0))
* **history:** commits replaced or grafted with git replace were shown as they were before ([3f784fb](https://github.com/Atypical-Consulting/FlowForge/commit/3f784fb9e9e75b5e7f78fd65cab03c2d12deb420))
* **history:** one commit with an absurd date replaced the whole history with an error ([a36c72f](https://github.com/Atypical-Consulting/FlowForge/commit/a36c72f8099af01a300cbebad6be547100345b82))
* **history:** say "1 file changed" ([ece2ba3](https://github.com/Atypical-Consulting/FlowForge/commit/ece2ba350c2d267a8ef264b62ac43255f4515bf9))
* **history:** show the history while files keep changing ([6e0c437](https://github.com/Atypical-Consulting/FlowForge/commit/6e0c43721d7a41a7b156908d36cc33db8872f2a6))
* **history:** the history could take forever to appear while files kept changing ([de51cdd](https://github.com/Atypical-Consulting/FlowForge/commit/de51cdd8ea127f3b0d963ad610214a4fb48b564d))
* **history:** the start of long Arabic or Hebrew messages and names was cut ([aea3aed](https://github.com/Atypical-Consulting/FlowForge/commit/aea3aed1a7b69acce0cb48751119eecca5507fda))
* **icons:** the application icon had a checkerboard instead of a transparent background ([054754e](https://github.com/Atypical-Consulting/FlowForge/commit/054754ec23ca5db215ff6d7068ce323bd07bb5b2))
* **init-repo:** a new repository ignored the default branch of the settings ([44ff02c](https://github.com/Atypical-Consulting/FlowForge/commit/44ff02ce8290237008afc2e37d7ca63128aa7223))
* **init-repo:** the README typed for a new repository was lost on Escape ([ad60674](https://github.com/Atypical-Consulting/FlowForge/commit/ad606747aff1bd6dafa41d9ff7f4e54d3b68e861))
* **init:** no .gitignore was suggested for a .NET solution in the new .slnx format ([7a4bfac](https://github.com/Atypical-Consulting/FlowForge/commit/7a4bfac00e548566c7a2be3d2d6723b5348b305b))
* **init:** templates that failed to load read "No templates match your search" ([c955f6e](https://github.com/Atypical-Consulting/FlowForge/commit/c955f6e3df54b72f925ee892ba238846f474696c))
* **init:** the reason a repository could not be created is announced ([f7a4a6b](https://github.com/Atypical-Consulting/FlowForge/commit/f7a4a6bbd30d22f9a23368d1bbefbca061adcf53))
* **insights:** branches that failed to load read "No branches found" ([571118e](https://github.com/Atypical-Consulting/FlowForge/commit/571118e0625b674a2dff5173df32d67b89841a1d))
* **insights:** drop the figures of the previous repository ([eda55bd](https://github.com/Atypical-Consulting/FlowForge/commit/eda55bdfbdf4d657bcc65e18ce0d3b40e12d5535))
* **insights:** said "No branches found" and 0 active branches while reading them ([d0db146](https://github.com/Atypical-Consulting/FlowForge/commit/d0db146a02db0713a8635c2c0d5863ee810e2363))
* **insights:** the activity chart counted in half commits ([eaf6456](https://github.com/Atypical-Consulting/FlowForge/commit/eaf645624ce53ee12fbfe247ab33f80af6e6a77c))
* **insights:** the activity chart drew distant days side by side ([b71874a](https://github.com/Atypical-Consulting/FlowForge/commit/b71874a25e24b62864c9596739ce3c74274899f2))
* **insights:** the scale of the activity chart could not be read in the light theme ([6c14680](https://github.com/Atypical-Consulting/FlowForge/commit/6c146800e2f23ae35a8fc04db3034f817c9dd897))
* last pass of the bug hunt on known leftovers ([9264d60](https://github.com/Atypical-Consulting/FlowForge/commit/9264d60a10f3f35548ef42e6853f7812c8cf8639))
* **layout:** a blade closed while being resized kept the unsaved width ([75f25a7](https://github.com/Atypical-Consulting/FlowForge/commit/75f25a7d6efe155f0abe4d7096f092c3f7e6d2df))
* **layout:** a pull request being written vanished when two blades opened on top ([4a50e12](https://github.com/Atypical-Consulting/FlowForge/commit/4a50e127fb849acf6abc2896eb66f9ef950ef043))
* **layout:** the sidebar stayed hidden after closing an expanded blade or changing repository ([5853f4a](https://github.com/Atypical-Consulting/FlowForge/commit/5853f4a8994405829c2d3765117a7280764597a5))
* **layout:** Toggle Sidebar did nothing visible while a blade was expanded ([7e04110](https://github.com/Atypical-Consulting/FlowForge/commit/7e04110513edff8016c38efbc988768e6da16a4a))
* lift the known limits left by the bug hunt ([7f88a71](https://github.com/Atypical-Consulting/FlowForge/commit/7f88a7111b58e1672834237062f30e9cb5c44525))
* **linux:** hooks, terminals and links failed from the AppImage ([ca4a208](https://github.com/Atypical-Consulting/FlowForge/commit/ca4a2088b18f9b1067e1b95e048d2a6282ad8cdc))
* **linux:** the .deb did not ask for git ([623208b](https://github.com/Atypical-Consulting/FlowForge/commit/623208b5d07ff3087a3ff84fc40789dc184d0504))
* **macos:** start without Homebrew, and update git2 to 0.22 ([f68538e](https://github.com/Atypical-Consulting/FlowForge/commit/f68538ea2d0900a87e18b6571928825ea6087a8b))
* **macos:** the app did not start on a Mac without Homebrew's OpenSSL ([c103350](https://github.com/Atypical-Consulting/FlowForge/commit/c103350dc1fa0147f71322003db8367dc9e94fd8))
* **markdown:** a link to a heading of another document opened it at the top ([175f448](https://github.com/Atypical-Consulting/FlowForge/commit/175f448dc8a40171d99a45cdb3c29d3d2140973f))
* **markdown:** Arabic and Hebrew text was laid out from left to right ([f94416f](https://github.com/Atypical-Consulting/FlowForge/commit/f94416f54ccd4f3546eed241bb5ea8ad17eb60cb))
* **markdown:** every image of a README started a new line ([0d6da9e](https://github.com/Atypical-Consulting/FlowForge/commit/0d6da9e3810215196fe5cc9eac252c481cb33d81))
* **markdown:** everything written as HTML in a README was missing ([ed48d87](https://github.com/Atypical-Consulting/FlowForge/commit/ed48d87ddd8414acd413230521ab5cc2aee615d0))
* **merge:** a fast-forward discarded staged changes ([608d81e](https://github.com/Atypical-Consulting/FlowForge/commit/608d81e67916710d46a2bb49fd4255bdd9d96d62))
* **merge:** merges skipped the hooks, filters and merge drivers of the repository ([8a2a693](https://github.com/Atypical-Consulting/FlowForge/commit/8a2a693184efa84f1b5813b2a1672e00c363a297))
* **merge:** name the files that prevent a merge ([937edd3](https://github.com/Atypical-Consulting/FlowForge/commit/937edd30414a282250ce4fdda581e3cbf2e8f75f))
* **merge:** refuse to start a merge during another operation ([63f1dc0](https://github.com/Atypical-Consulting/FlowForge/commit/63f1dc0bce372bd8f06a223643d4cf192aa0b392))
* **nuget:** packages with SemVer 2 versions were not found, or shown at an old version ([95e2464](https://github.com/Atypical-Consulting/FlowForge/commit/95e2464c1e23a077a646aa101bd51c8207059bf6))
* **open:** a folder of a repository that cannot be read was offered for a new one ([0b9b654](https://github.com/Atypical-Consulting/FlowForge/commit/0b9b6542c316fa7226a4a8f32b04eaa73ceff2a9))
* **palette:** a dialog opened from the palette had the cursor on its Close button ([436b3be](https://github.com/Atypical-Consulting/FlowForge/commit/436b3beb8dbe2ed64baec2b0f2371dd4710add4b))
* **palette:** announce the commands to screen readers and keep Escape working ([8eddb73](https://github.com/Atypical-Consulting/FlowForge/commit/8eddb73a65f725e6b3c3256e651eb4808ad84325))
* **palette:** Cmd/Ctrl+K did nothing while the focus was in a diff ([179bed0](https://github.com/Atypical-Consulting/FlowForge/commit/179bed09383c35e086a2798b62597dc11f983d38))
* **preferences:** saved preferences of an unexpected shape stopped the app from starting ([b1ea958](https://github.com/Atypical-Consulting/FlowForge/commit/b1ea9587c07799f0dd49ce7e11692123d008d8f1))
* **preferences:** the Git name and email could not be changed when they come from an included file ([7018768](https://github.com/Atypical-Consulting/FlowForge/commit/7018768c68417e37bc6bf54bc1545b07565f84e2))
* **pull:** with Git LFS behind a password, a pull failed and deleted the large files ([6112769](https://github.com/Atypical-Consulting/FlowForge/commit/6112769997b9aed32c7e1a31056fb4691779ae5c))
* **push:** a branch started from origin/main kept comparing itself with main after a push ([c8c7481](https://github.com/Atypical-Consulting/FlowForge/commit/c8c7481f6614637327dab08566496c7fd593227c))
* **push:** say why a push was refused instead of the raw libgit2 text ([085c881](https://github.com/Atypical-Consulting/FlowForge/commit/085c8811fa1c05284a5656cf4ca7dc843ce4d4b1))
* **push:** the pre-push hook was skipped ([124196f](https://github.com/Atypical-Consulting/FlowForge/commit/124196f65b6e3da0726cd00ffa9d6fb587880158))
* **refresh:** nothing was updated while files kept changing on a slow disk ([a864b61](https://github.com/Atypical-Consulting/FlowForge/commit/a864b612517f638446105e99269dff672b0a751f))
* **repository:** a late reply could bring back an outdated list ([f630f52](https://github.com/Atypical-Consulting/FlowForge/commit/f630f52d78336d654c1dde2a0421d6d04259ecaf))
* **repository:** a repository that belongs to another user was refused without a way in ([5005178](https://github.com/Atypical-Consulting/FlowForge/commit/5005178f2ac0485770673da67ea043c3f8cd8933))
* **repository:** a repository with one file that may not be read could not be opened ([f0c019c](https://github.com/Atypical-Consulting/FlowForge/commit/f0c019ce3317dc82cf9fd638724d38a1bb8df282))
* **repository:** an operation failing after a switch blamed the new repository ([195cca7](https://github.com/Atypical-Consulting/FlowForge/commit/195cca7f156752a096f09127366c26c687e5f636))
* **repository:** one file whose name is not UTF-8 kept a repository from opening ([7491fe0](https://github.com/Atypical-Consulting/FlowForge/commit/7491fe08567990b4d5418df2672ae6fd45496efd))
* **repository:** opening a bare, reftable, SHA-256 or sparse-index repository failed with jargon ([6809e98](https://github.com/Atypical-Consulting/FlowForge/commit/6809e98f8257bb23df143a0d297020392fb1e543))
* **repository:** opening a folder inside a repository offered to run git init in it ([11d1c10](https://github.com/Atypical-Consulting/FlowForge/commit/11d1c10d47d252aa0a5f5fc6b77a2404bddf74a8))
* **repository:** switching repositories quickly could act on the wrong one ([0cee721](https://github.com/Atypical-Consulting/FlowForge/commit/0cee721d885bf891e79f901840d511b3a2b0036b))
* **repository:** write sizes above 1024 MB in GB ([1d5d07e](https://github.com/Atypical-Consulting/FlowForge/commit/1d5d07ee1a145235c5a13313f86994ef3f65efb4))
* **repos:** list a repository once however it was opened ([e4a620d](https://github.com/Atypical-Consulting/FlowForge/commit/e4a620d5a74bb58e8bbcc45d947cff227f4edf0e))
* **repos:** share pinned repositories between the welcome page and the switcher ([e4fdfe2](https://github.com/Atypical-Consulting/FlowForge/commit/e4fdfe2d783e32be38a0cddfdf50dd184416fd30))
* **repos:** shorten a long repository name in the header ([4ca43c5](https://github.com/Atypical-Consulting/FlowForge/commit/4ca43c52fac1e28434ea8f2fe95817fc4c01581d))
* **repos:** stop when the user stays on the open repository ([49320fa](https://github.com/Atypical-Consulting/FlowForge/commit/49320fa329078d40e356582de46129ce6403dbd6))
* **repos:** the list of recent repositories could be lost without a word ([8c3fb95](https://github.com/Atypical-Consulting/FlowForge/commit/8c3fb957c3e65d717df54978604c594545896909))
* second wave of the bug hunt ([5ad4917](https://github.com/Atypical-Consulting/FlowForge/commit/5ad4917d7d0803def27c97ad65799407a886a291))
* **settings:** a choice that could not be saved was lost without a word ([4bf96e6](https://github.com/Atypical-Consulting/FlowForge/commit/4bf96e699b61e281032d2d93e6a20d054831e325))
* **settings:** a default branch with an impossible name was saved in the Git configuration ([f891466](https://github.com/Atypical-Consulting/FlowForge/commit/f8914660bee8191159c2579efa91ea7cca240362))
* **settings:** choosing two title bar modes quickly could apply the first ([6e26a76](https://github.com/Atypical-Consulting/FlowForge/commit/6e26a76b69ac10e4d194afea2b0ae242fcc0a78e))
* **settings:** keep every one of several quick changes ([bbadcbd](https://github.com/Atypical-Consulting/FlowForge/commit/bbadcbde800624d137b3cbefc38b2ee2ae391a0b))
* **settings:** saving the Git identity failed without a ~/.gitconfig, and emptying it wrote a blank one ([d13aac5](https://github.com/Atypical-Consulting/FlowForge/commit/d13aac5717978fb41ffbe786a5184c40eac2a995))
* **settings:** the page and the docs described uses of the editor and terminal that do not exist ([1bb3264](https://github.com/Atypical-Consulting/FlowForge/commit/1bb3264c4c7f3673c84b69d0f127cf12405d954e))
* **settings:** two git settings saved at once could fail or keep the older value ([4c25a82](https://github.com/Atypical-Consulting/FlowForge/commit/4c25a825b110acb149de956e5e0d09837eecc9ae))
* seventh wave of the bug hunt, git and GitHub ([22e1a32](https://github.com/Atypical-Consulting/FlowForge/commit/22e1a32fdb5d1b31022ade8c4324cc29500704b7))
* seventh wave of the bug hunt, interface ([ced6166](https://github.com/Atypical-Consulting/FlowForge/commit/ced61669d2b6e1bb602b867794bd59f599ab04b1))
* **sidebar:** a refresh erased why a stash or a tag action had failed ([450b5ae](https://github.com/Atypical-Consulting/FlowForge/commit/450b5ae2b2cc16fcf68b759df6ae16c1d6883b8a))
* **sidebar:** lists not read yet, or that could not be read, were shown as empty ([1c0e572](https://github.com/Atypical-Consulting/FlowForge/commit/1c0e57266992b94346372a58c8dce50cefe93126))
* **sidebar:** stashes, tags and worktrees had no name left in a narrow sidebar ([e124cb5](https://github.com/Atypical-Consulting/FlowForge/commit/e124cb551c749d3c95502d0c8dc8a6998bf0650e))
* **sidebar:** why a stash or a tag failed vanished when a list was refreshed ([cf8b307](https://github.com/Atypical-Consulting/FlowForge/commit/cf8b307e7d71c7359eddc719d507d93a62cabbae))
* **site:** the menu of the home page was unreadable in the dark theme ([58264ac](https://github.com/Atypical-Consulting/FlowForge/commit/58264ac3e6af06d11f448b0265dd58f468a295d2))
* sixth wave of the bug hunt, git and GitHub ([10c19bb](https://github.com/Atypical-Consulting/FlowForge/commit/10c19bbceb66950b923a6011209a3e0287989849))
* sixth wave of the bug hunt, interface ([f03e2ee](https://github.com/Atypical-Consulting/FlowForge/commit/f03e2ee34926782ffed637a06fc4096b4addff45))
* **ssh:** remotes were unreachable without an SSH agent ([e2830ec](https://github.com/Atypical-Consulting/FlowForge/commit/e2830ec592738b78b2411362387f849fca0f580c))
* **staging:** "Unstage all" and undoing a commit marked sparse files as deleted ([48d4ddf](https://github.com/Atypical-Consulting/FlowForge/commit/48d4ddf1a244418ab0fc963dbff88e59ba1f180e))
* **staging:** a commit made right after staging a file could leave the file out ([0352267](https://github.com/Atypical-Consulting/FlowForge/commit/035226728a4135001695a3b57975862f3b75f28c))
* **staging:** a file brought back by a nested .gitignore was never listed ([a9e539b](https://github.com/Atypical-Consulting/FlowForge/commit/a9e539b4942c0349df090b80418b488f1e14daaf))
* **staging:** a file brought back by a new nested .gitignore was not listed ([7263746](https://github.com/Atypical-Consulting/FlowForge/commit/7263746e8838fb536aaeeba2150514b65a33cddb))
* **staging:** a file with a working-tree-encoding was committed in that encoding ([f9cb55f](https://github.com/Atypical-Consulting/FlowForge/commit/f9cb55f8522723fa0456ec5533ffde538e879357))
* **staging:** a folder replaced by a link was staged with the files behind the link ([c2430d7](https://github.com/Atypical-Consulting/FlowForge/commit/c2430d76868e90af37abf3b68405067ca1ed3875))
* **staging:** a hunk that changed after being displayed was staged by position ([a6dfb7f](https://github.com/Atypical-Consulting/FlowForge/commit/a6dfb7f216ec426109eb76cf984b4d37dd64985d))
* **staging:** a named pipe in the repository hung Stage all, and its page in the file browser ([c6eeb29](https://github.com/Atypical-Consulting/FlowForge/commit/c6eeb29c661bd72d2cd5e106bd82fdc6d84b4eba))
* **staging:** an edit made in the same second as a commit became invisible to git ([5cf0e1d](https://github.com/Atypical-Consulting/FlowForge/commit/5cf0e1d02e2b91178cb95bc365cd6f6c753d1f71))
* **staging:** files left out by a sparse checkout were shown, and staged, as deleted ([61ed6ba](https://github.com/Atypical-Consulting/FlowForge/commit/61ed6bafb0318ec983020297b8863fbdc519b46b))
* **staging:** just looking at the changes staged a file renamed in case only ([2193ec3](https://github.com/Atypical-Consulting/FlowForge/commit/2193ec34dffd7aad0247af90a4e3757736aac346))
* **staging:** keep the focus on the selected file when it moves ([ede7f07](https://github.com/Atypical-Consulting/FlowForge/commit/ede7f07fbff8c5040820e0d2a97d4553b2f8932a))
* **staging:** let Enter press the focused button of the file list ([347d713](https://github.com/Atypical-Consulting/FlowForge/commit/347d713bcb670330e6cf48a82477a1cb33cd5b12))
* **staging:** limit Stage All and the arrow keys to the listed files ([fa20863](https://github.com/Atypical-Consulting/FlowForge/commit/fa20863e818607b30b0afbdbc6db904cc346e6a9))
* **staging:** on macOS, a file committed with separate accents showed as deleted ([9341b9b](https://github.com/Atypical-Consulting/FlowForge/commit/9341b9bd67982e7329a5a1a6ad9d0a8d3ceb3e3a))
* **staging:** on macOS, parts of a file committed with separate accents could not be staged ([5a1cee8](https://github.com/Atypical-Consulting/FlowForge/commit/5a1cee8a3b5c370fcb64bbee0240d85fdc6a46c5))
* **staging:** reach every file with the keyboard, and keep the place in the list ([527b1e9](https://github.com/Atypical-Consulting/FlowForge/commit/527b1e997c36a9f8b1dc191bb6746847ccc63739))
* **staging:** say why the file status could not be read ([18dc070](https://github.com/Atypical-Consulting/FlowForge/commit/18dc0709c3e58976d05a75b0401e0712d867a6e8))
* **staging:** staging a file full of conflict markers marked it as resolved ([43dd6f9](https://github.com/Atypical-Consulting/FlowForge/commit/43dd6f941c05bc775a7c810b19541c52a8684bf9))
* **staging:** staging many or large files could take back what a terminal staged meanwhile ([ac93f97](https://github.com/Atypical-Consulting/FlowForge/commit/ac93f97a6eb137fd4b9e5353fd810c3e4b2c60c5))
* **staging:** thousands of changed files froze the window for two seconds ([8f2c0e5](https://github.com/Atypical-Consulting/FlowForge/commit/8f2c0e55e37e352ce0eeb449f2cb931e24f1b482))
* **staging:** unstage or stage a renamed file as a whole ([d43b98e](https://github.com/Atypical-Consulting/FlowForge/commit/d43b98ea35acebfadbbf44c9b04ab648e6243f06))
* **stash:** dropping two stashes quickly could drop the wrong one ([5196de3](https://github.com/Atypical-Consulting/FlowForge/commit/5196de3fda77a7dda84ed72b8c1d9cfb113e7b0a))
* **stash:** name the files that prevent applying a stash ([2da9a63](https://github.com/Atypical-Consulting/FlowForge/commit/2da9a632c30bd188f9b96a813620e8d8d68a5733))
* **stash:** stashing left LFS pointers behind and could lose a folder replaced by a link ([6b7c65d](https://github.com/Atypical-Consulting/FlowForge/commit/6b7c65dcfb20c5bcd05431e7642e128aaaf738a4))
* **sync:** "Push now" and "Retry" acted on whichever repository was open ([cc95f47](https://github.com/Atypical-Consulting/FlowForge/commit/cc95f47463ad3b2a318406a7dea15b72009dfc31))
* **sync:** a branch pushed from a single-branch clone was never tracked ([16b32b2](https://github.com/Atypical-Consulting/FlowForge/commit/16b32b280271530f12f7c9b5aeba3ec034a7fb12))
* **sync:** a long push, pull or fetch did not tell how far it was ([5ca20c7](https://github.com/Atypical-Consulting/FlowForge/commit/5ca20c739d65a3c447e4acd87b0aeff9853a22c8))
* **sync:** a pull that had to merge without a git identity showed git's raw text ([f45d17b](https://github.com/Atypical-Consulting/FlowForge/commit/f45d17b349eedad529bb849cb990bdfa15eaad51))
* **sync:** a push, pull or fetch that took too long could not be stopped ([7e27422](https://github.com/Atypical-Consulting/FlowForge/commit/7e27422576f22ad81d722789524eb37e7733c19f))
* **sync:** auto-fetch complained that origin was not found in a repository without a remote ([c28b68b](https://github.com/Atypical-Consulting/FlowForge/commit/c28b68b84aee064d65abc20c39a4ecff67b94ed3))
* **sync:** cloning or fetching a large repository froze the window ([59563b0](https://github.com/Atypical-Consulting/FlowForge/commit/59563b0350a3d7e45f9b909fba502c44bcf2e9b1))
* **sync:** Commit & Push could push the repository you switched to ([afbf7ea](https://github.com/Atypical-Consulting/FlowForge/commit/afbf7ea3156dc2ba15064a9360e2ed9ff89a643f))
* **sync:** fetching into a shallow clone of a local folder corrupted it ([c1ccc5d](https://github.com/Atypical-Consulting/FlowForge/commit/c1ccc5de2abcb142dbd9793ecc19c1dc55f15230))
* **sync:** opened from the Finder, the app did not see the proxy or the SSH agent of the shell ([d331fc0](https://github.com/Atypical-Consulting/FlowForge/commit/d331fc05abd61e741e52bf73895838b9d52ff138))
* **sync:** pull failed on a pull request checked out by gh, in a single-branch clone, and on a branch that follows a local one ([69f6a9f](https://github.com/Atypical-Consulting/FlowForge/commit/69f6a9ff23bcb9b35d5737c4ebbebae88bed54d0))
* **sync:** pull fast-forwarded although pull.ff or merge.ff is false ([cefaceb](https://github.com/Atypical-Consulting/FlowForge/commit/cefacebe6c3b9f9e06ac4e4414be090db686b017))
* **sync:** pull merged although pull.rebase or pull.ff=only is set ([41d1d7a](https://github.com/Atypical-Consulting/FlowForge/commit/41d1d7ad11b3c272b47bcabb93d054645eb8d2d1))
* **sync:** push went straight to the branch when the remote is set to take a review ([efbc343](https://github.com/Atypical-Consulting/FlowForge/commit/efbc343c00ea4918c9aa2ab491eea8027c19c27a))
* **sync:** push, pull and fetch ignored the remote the current branch tracks ([a21efa7](https://github.com/Atypical-Consulting/FlowForge/commit/a21efa7088408dd1e35aec1be506435245f4a575))
* **sync:** push, pull, fetch and clone ignored ~/.ssh/config, proxies, headers and private certificates ([31ab0cf](https://github.com/Atypical-Consulting/FlowForge/commit/31ab0cf085e039fccd679a4862b77635b7b69254))
* **sync:** sizes above 4 GB started again from zero ([b6b54bd](https://github.com/Atypical-Consulting/FlowForge/commit/b6b54bd5beba559e18bda85cf72063c85d26990a))
* **sync:** stop announcing "0 new commits, 0 updated branches" after a fetch ([8c32a4d](https://github.com/Atypical-Consulting/FlowForge/commit/8c32a4d58ba91ec73c318c7b1515b0e6addbd2dc))
* **sync:** stop saying a branch matches its remote when it has commits to push ([10fdce3](https://github.com/Atypical-Consulting/FlowForge/commit/10fdce328a2e5ccabe1c6b948b745f60b7645d51))
* **sync:** switching branch while a pull was fetching switched you back ([dff3f9d](https://github.com/Atypical-Consulting/FlowForge/commit/dff3f9da1a16f5d549bdec23366c40783f46e64e))
* **sync:** the branch of a fork checked out by gh was pushed to origin instead of the fork ([7f7f7a0](https://github.com/Atypical-Consulting/FlowForge/commit/7f7f7a0864b390e2b3ed949faf64009704b66b38))
* **sync:** the message of a failed push, pull or fetch leaves when it is tried again ([007a3bb](https://github.com/Atypical-Consulting/FlowForge/commit/007a3bb252260cbc06b33b2a96a708044fa9935f))
* **sync:** use one remote and one guard for the shortcuts and commit-and-push ([55cbf54](https://github.com/Atypical-Consulting/FlowForge/commit/55cbf5478bea6e8a1535f69a0c1bd31e27b046c2))
* **sync:** use the Default remote setting for push, pull and fetch ([da05ef4](https://github.com/Atypical-Consulting/FlowForge/commit/da05ef428f1f50a934a73536995764a473098139))
* **tags:** an alias of a deleted tag hid every tag ([bfbc62c](https://github.com/Atypical-Consulting/FlowForge/commit/bfbc62c145291528dff15d56509af2662a6c8604))
* **tags:** annotated tags were not signed although tag.gpgSign asks for it ([f0ff6d6](https://github.com/Atypical-Consulting/FlowForge/commit/f0ff6d62a0ea1744b1bd4f2211d7e2ef299e3f66))
* **tags:** thousands of tags slowed the whole window down ([7eca2fa](https://github.com/Atypical-Consulting/FlowForge/commit/7eca2fae29e164f6d5217e3708450ac464dcff23))
* **terminal:** "Open in terminal" did nothing on Linux and Windows ([980b4fa](https://github.com/Atypical-Consulting/FlowForge/commit/980b4faa9a437090c2a2870534efe773b62b040c))
* **terminal:** PowerShell and cmd did not open in folders with an apostrophe or & ([c5200f5](https://github.com/Atypical-Consulting/FlowForge/commit/c5200f5d01db260fcfc31e6dd235c96707f99ce8))
* the packaged app on Linux and Windows ([8133942](https://github.com/Atypical-Consulting/FlowForge/commit/813394253cea803b7626f9d3734291791180248b))
* **theme:** much of the light theme was too pale to read ([6802a6b](https://github.com/Atypical-Consulting/FlowForge/commit/6802a6b9efc1c2063f770e2724b95aabcae9d672))
* third wave of the bug hunt, backend ([c99dcb4](https://github.com/Atypical-Consulting/FlowForge/commit/c99dcb47643bf3f9a58762a1ed18a1cbdb2c555e))
* third wave of the bug hunt, frontend ([91e9435](https://github.com/Atypical-Consulting/FlowForge/commit/91e94357442f88028aaf3c87f81434329459221c))
* **toolbar:** an action that failed said nothing ([239d7bd](https://github.com/Atypical-Consulting/FlowForge/commit/239d7bdf59f6da6e6a8e21ed50636b1cd5b9fcfc))
* **toolbar:** nothing said that a push, pull or fetch was running in a narrow window ([4cb2474](https://github.com/Atypical-Consulting/FlowForge/commit/4cb24748146f92d1db18ed49ba6572f0c14dfc09))
* **toolbar:** show Undo as soon as a repository is opened ([9d4421f](https://github.com/Atypical-Consulting/FlowForge/commit/9d4421fc23f51c3d01e15331d1452a395584c3c8))
* **toolbar:** the "..." menu closed by itself during a push, out of reach of Cancel ([1a210c8](https://github.com/Atypical-Consulting/FlowForge/commit/1a210c8f7f22c3039f0a257cc9c034cb748fbe8f))
* **topology:** colour the branch labels by the repository's own Gitflow names ([3a52037](https://github.com/Atypical-Consulting/FlowForge/commit/3a520374d0bc58232ebda2ad22c54a9e88dac5c7))
* **topology:** list "Show History" only once in the command palette ([0fc4eeb](https://github.com/Atypical-Consulting/FlowForge/commit/0fc4eeb95d1fbfcadcaabb42f64798f315b9e68c))
* **ui:** a button had no name while only its spinner showed ([0acfd23](https://github.com/Atypical-Consulting/FlowForge/commit/0acfd23c994922a9f3905a2614f0a840c343314f))
* **ui:** a button had no name while only its spinner showed ([1474073](https://github.com/Atypical-Consulting/FlowForge/commit/1474073c0ee77f8fe61644a8fd8babf7055b533a))
* **ui:** a dialog dropped a letter of a text typed very fast ([6e60ebe](https://github.com/Atypical-Consulting/FlowForge/commit/6e60ebe926ca7bec340e50a3a84afd936cef731f))
* **ui:** a dialog was locked, or could be sent twice, while a list was refreshed ([1d5a078](https://github.com/Atypical-Consulting/FlowForge/commit/1d5a078f7889a1459326b76bdd244cd02b8bae8a))
* **ui:** a double click on a button made its dialog flash and vanish ([c5495ea](https://github.com/Atypical-Consulting/FlowForge/commit/c5495eafb8857d128f59b802af8e6693bd80d51d))
* **ui:** a tooltip at the right edge left a scrollbar under the window ([ba5ef4c](https://github.com/Atypical-Consulting/FlowForge/commit/ba5ef4c6b4a3b1ba472d61803fb991dea8afc0fe))
* **ui:** branches, tags and stashes flickered and lost clicks at every refresh ([9171d2a](https://github.com/Atypical-Consulting/FlowForge/commit/9171d2ae39a12453f4f922244f7af16beca63859))
* **ui:** buttons were cut off in a small window or at 200% ([5266061](https://github.com/Atypical-Consulting/FlowForge/commit/52660610d3932ceef4fb9290f42187cabc7997ce))
* **ui:** centre the empty, loading and error states of a blade ([c078624](https://github.com/Atypical-Consulting/FlowForge/commit/c0786245977cb2a2688c96d77c02bb1693dc8004))
* **ui:** dates were in the language of the system among English texts ([e74a074](https://github.com/Atypical-Consulting/FlowForge/commit/e74a074f33a3a7875abedfabed3ccf396ef52266))
* **ui:** keep the menu and the commit form usable in a small window ([bde3406](https://github.com/Atypical-Consulting/FlowForge/commit/bde3406b348311f5973ccae2890c61d733a21929))
* **ui:** lists of thousands of files or branches froze the window ([e69c37f](https://github.com/Atypical-Consulting/FlowForge/commit/e69c37fde9607348b480b8c489fd8beedc3f02f1))
* **ui:** show the file icons in the light theme ([35d82f3](https://github.com/Atypical-Consulting/FlowForge/commit/35d82f302fb10fd8a9f5d9232387fc9406393603))
* **ui:** stop messages from covering buttons, and make them opaque ([c70aadd](https://github.com/Atypical-Consulting/FlowForge/commit/c70aadd8c32144d348ea25a97e302e06ec11a405))
* **ui:** the window could be made so narrow that its buttons overlapped ([0e5f8c6](https://github.com/Atypical-Consulting/FlowForge/commit/0e5f8c65d6f2b5857f625aedb999af47755849ef))
* **undo:** the question could name an older operation than the one undone ([ec2c66f](https://github.com/Atypical-Consulting/FlowForge/commit/ec2c66fdc5c50a9cdc7944ba2faa86e22d9f48a7))
* **undo:** undoing an amend brought the staged changes back unstaged ([fdbe5b6](https://github.com/Atypical-Consulting/FlowForge/commit/fdbe5b6308c465ce4c355e23de80c14f1c28fc83))
* **viewer-3d:** a damaged 3D model was explained with parser errors ([7cac8ab](https://github.com/Atypical-Consulting/FlowForge/commit/7cac8abaa4641053cffffa7f140483f26bd601d1))
* **viewer-3d:** show models with embedded textures or buffers ([954552c](https://github.com/Atypical-Consulting/FlowForge/commit/954552cbbeb1944cc768db9dd91fa35ae79281db))
* **viewer-3d:** show the model as of the commit it was opened from ([8fd0682](https://github.com/Atypical-Consulting/FlowForge/commit/8fd06825b72a8bba68674d37275660bdedebf953))
* **viewer-3d:** the model could stay blank after the graphics context was lost ([c26b1ab](https://github.com/Atypical-Consulting/FlowForge/commit/c26b1ab5704fbabc096ccaa7519b458b1167dbb5))
* **viewer:** opening a very large image never ended ([873d8ef](https://github.com/Atypical-Consulting/FlowForge/commit/873d8ef8e4a76320c4b37ccf5dfaca94b65ea90e))
* **viewers:** follow commits and checkouts while a file is open ([12c5464](https://github.com/Atypical-Consulting/FlowForge/commit/12c54643ac476072710345a7a90540450a2f465c))
* **watcher:** a repository folder that is made again was no longer watched ([f0aea52](https://github.com/Atypical-Consulting/FlowForge/commit/f0aea52345dc6f6d3abc16afc5226339295c1a90))
* **watcher:** remotes added or upstreams changed in a terminal went unnoticed ([a2b3e3e](https://github.com/Atypical-Consulting/FlowForge/commit/a2b3e3e0d61e1779cf8872cc8ac2f3c81c650ce5))
* **welcome:** a dropped or picked file is refused instead of offered for initialization ([a98b1e3](https://github.com/Atypical-Consulting/FlowForge/commit/a98b1e3ce7ed466433e0b3671c52e9a7ad1be0b7))
* **welcome:** the page could not be scrolled in a low window ([6abcf00](https://github.com/Atypical-Consulting/FlowForge/commit/6abcf00f5795d72c8b380e3d3f1602f6acea2ee0))
* **welcome:** the status tooltip covered the name of a repository under the pointer ([e132c4f](https://github.com/Atypical-Consulting/FlowForge/commit/e132c4fe26c73e5584b50fc9697a301a818de429))
* **worktrees:** a long path ran out of its box in the delete dialog ([55ae446](https://github.com/Atypical-Consulting/FlowForge/commit/55ae44640c0b6e6586fee7c946f4175fb69d6f46))
* **worktrees:** a new worktree had LFS pointers instead of files ([10efd6e](https://github.com/Atypical-Consulting/FlowForge/commit/10efd6e4fc8f4a90ee581518e19c4c18e61856aa))
* **worktrees:** say that "Use current HEAD" creates a branch ([fc10b08](https://github.com/Atypical-Consulting/FlowForge/commit/fc10b085f153538131df9a83e3a4f55a4057559f))


### Performance Improvements

* **branches:** list the branches with about half the file reads ([2f137eb](https://github.com/Atypical-Consulting/FlowForge/commit/2f137ebce8ab9874b841c6d968533478c42a2914))
* **branches:** read the counts of all branches in one call, not one per row ([9c61c0b](https://github.com/Atypical-Consulting/FlowForge/commit/9c61c0b25a7aa8e38dabccfc647d1654068f8421))
* **history:** load the history as soon as a repository opens ([a4de8e0](https://github.com/Atypical-Consulting/FlowForge/commit/a4de8e0723c3b6e31919026d22e7be6485ab404c))
* **status:** go through the working tree once after a change, not two or three times ([a2718d9](https://github.com/Atypical-Consulting/FlowForge/commit/a2718d9eedd56a128d93160f1e987a6a75339983))


### Reverts

* ask again before leaving a conventional message in progress ([20d4589](https://github.com/Atypical-Consulting/FlowForge/commit/20d458904a15f162aa3244d699e884357bf72544))

## [1.8.0] - 2026-02-15

### Added

- **Enhanced Diff Viewer**
  - Collapsible unchanged code regions with "Show N unchanged lines" expander
  - Word-level (character-level) diff highlighting within changed lines
  - Persistent diff view mode preference (split/unified) across sessions

- **Inline Conflict Resolution**
  - Two-pane diff view (ours vs theirs) with editable result panel
  - One-click hunk resolution: accept ours, theirs, or both with undo support
  - Manual merged result editing with syntax highlighting and reset
  - Mark file as resolved with auto-staging and toast confirmation
  - Conflict count badge in toolbar

- **Hunk & Line Staging**
  - Stage/unstage individual hunks from diff viewer via gutter controls
  - Stage/unstage individual lines with clickable glyph margin checkboxes
  - Keyboard shortcuts (Shift+click range, Ctrl+Shift+S/U)
  - Partial-stage indicator (yellow half-circle) in staging panel

- **Git Insights Dashboard** (new extension)
  - Commit activity chart with configurable time ranges (7/30/90 days)
  - Contributor breakdown with commit counts and click-to-filter
  - Branch health overview with staleness flags and quick actions
  - Repository stats cards (total commits, branches, contributors, repo age)
  - Gravatar avatars in commit history views with initials fallback

- **Visualization & Welcome Polish**
  - Commit heat map on topology graph colored by recency with legend
  - Hover tooltips on commit nodes (hash, author, date, subject)
  - Pinned repositories on welcome screen with persistent pin state
  - Repository health indicators (clean/dirty/ahead/behind/diverged) on welcome cards
  - Quick actions on repo cards (open, open in terminal, remove from recents)

- **Workspace Layout Presets**
  - Four presets: Review, Commit, Explore, Focus via toolbar View menu
  - Focus mode via double-click on panel header, Esc to exit
  - Panel toggle via Panels menu with Cmd+\ sidebar shortcut
  - Panel sizes persist across sessions with "Reset to default" option

## [1.0.0] - 2026-02-04

### Added

- **Core Git Operations**
  - File staging and unstaging with visual diff viewer
  - Commit creation with conventional commit support
  - Branch management (create, switch, merge, delete)
  - Tag management (lightweight and annotated)
  - Stash operations (save, pop, apply, drop)

- **Gitflow Workflow**
  - Start and finish feature branches
  - Start and finish release branches
  - Start and finish hotfix branches
  - Automatic merging and tagging

- **Visual Features**
  - Interactive commit topology graph
  - Resizable three-panel layout
  - File tree view with status indicators
  - Monaco-based diff viewer with syntax highlighting

- **Worktree Management**
  - Create and manage multiple worktrees
  - Switch between worktrees
  - Remove worktrees safely

- **Conventional Commits**
  - Type selector (feat, fix, docs, style, refactor, test, chore)
  - Scope autocomplete from recent commits
  - Breaking change support
  - Real-time validation

- **User Experience**
  - Catppuccin Mocha dark theme throughout
  - Smooth animations with Framer Motion
  - Keyboard shortcuts
  - Recent repositories list
  - Drag-and-drop folder opening

- **Technical Foundation**
  - Tauri 2 for cross-platform desktop app
  - React 19 with TypeScript
  - Rust backend with libgit2 (git2-rs)
  - Type-safe IPC with tauri-specta
  - Zustand for state management
  - TanStack Query for async data

[1.0.0]: https://github.com/phmatray/git-ai/releases/tag/v1.0.0
