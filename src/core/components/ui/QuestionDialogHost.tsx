import { listen } from "@tauri-apps/api/event";
import { type FormEvent, useCallback, useEffect, useId } from "react";
import { create } from "zustand";
import { toast } from "@/framework/stores/toast";
import { commands, type SyncProgress } from "../../../bindings";
import { Button } from "./button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "./dialog";
import { Input } from "./input";

interface Question {
  id: number;
  /** As ssh or git words it, e.g. "Enter passphrase for key '...':" */
  prompt: string;
  /** Stops what is asking */
  cancel: () => Promise<unknown>;
}

const useQuestionStore = create<{ question: Question | null }>(() => ({
  question: null,
}));

/** The next question comes at once, if any: a password after a user name. */
const NEXT_DELAY = 300;
let closeTimer: ReturnType<typeof setTimeout> | undefined;

/** Ask for what ssh or git needs to go on: a passphrase, a user name... */
export function showQuestion(question: Question) {
  clearTimeout(closeTimer);
  useQuestionStore.setState({ question });
}

/** What was asking has ended. */
export function closeQuestion() {
  clearTimeout(closeTimer);
  useQuestionStore.setState({ question: null });
}

const report = (e: unknown) =>
  toast.error(`The answer could not be given: ${String(e)}`);

/** Shows the question of `showQuestion`. Mount exactly once, in App. */
export function QuestionDialogHost() {
  const question = useQuestionStore((s) => s.question);
  const inputId = useId();

  // A checkout, a merge or a new worktree may have to download files
  useEffect(() => {
    const unlisten = listen<SyncProgress>("server-question", ({ payload }) => {
      if (payload.event === "question")
        showQuestion({ ...payload.data, cancel: () => commands.cancelSync() });
      else closeQuestion();
    });
    return () => {
      unlisten.then((stop) => stop()).catch(console.error);
    };
  }, []);

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!question) return;
    // Read from the field: the answer is kept nowhere else.
    const answer = String(new FormData(e.currentTarget).get("answer") ?? "");
    // Not yet: the dialog would vanish and come back between two questions.
    clearTimeout(closeTimer);
    closeTimer = setTimeout(closeQuestion, NEXT_DELAY);
    commands.answerQuestion(question.id, answer).catch(report);
  };

  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (next || !question) return;
      closeQuestion();
      question.cancel().catch(report);
    },
    [question],
  );

  return (
    <Dialog open={question !== null} onOpenChange={handleOpenChange}>
      <DialogContent size="sm" closeOnBackdropClick={false}>
        {question && (
          <form key={question.id} onSubmit={handleSubmit}>
            <DialogTitle>Sign in to the server</DialogTitle>
            <label
              htmlFor={inputId}
              className="block my-3 text-sm text-ctp-subtext0 break-words"
            >
              {question.prompt}
            </label>
            <Input
              id={inputId}
              name="answer"
              type={/^username/i.test(question.prompt) ? "text" : "password"}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              data-autofocus
            />
            <DialogFooter className="mt-5">
              <Button
                type="button"
                variant="ghost"
                onClick={() => handleOpenChange(false)}
              >
                Cancel
              </Button>
              <Button type="submit">Continue</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
