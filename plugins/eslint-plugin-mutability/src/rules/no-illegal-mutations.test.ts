import { RuleTester } from "eslint";
import { describe, it } from "vitest";
import tsParser from "@typescript-eslint/parser";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { noIllegalMutations } from "./no-illegal-mutations.ts";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const prelude = `
type User = { name: string };
type v<T> = T & { '~borrowed'?: true };
type ContextEntryKey<T = unknown> = { '~context-key': true } & { __value?: T };
function v<T extends object>(value: T): v<T> {
  return value as v<T>;
}
declare function ContextKey<T>(): ContextEntryKey<T>;
declare function MU<K extends ContextEntryKey>(key: K): K;
declare function fromContext<K extends ContextEntryKey>(key: K): v<K extends ContextEntryKey<infer T> ? T : never>;
`;

const thisDir = path.dirname(fileURLToPath(import.meta.url));
const fixtureImportConsumerFile = path.join(
  thisDir,
  "__fixtures__",
  "no-illegal-mutations.import-consumer.ts"
);

const tester = new RuleTester({
  languageOptions: {
    parser: tsParser,
    parserOptions: {
      projectService: {
        allowDefaultProject: ["*.ts", "*.tsx", "src/rules/__fixtures__/*.ts"],
        maximumDefaultProjectFileMatchCount_THIS_WILL_SLOW_DOWN_LINTING: 200
      }
    }
  }
});

tester.run("no-illegal-mutations", noIllegalMutations, {
  valid: [
    {
      filename: "no_illegal_mutations_mu_param.ts",
      code: `
${prelude}
function reset(/*mu*/user: User) {
  user.name = "";
}
`
    },
    {
      filename: "no_illegal_mutations_v_helper.ts",
      code: `
${prelude}
const owned = v({ name: "kermit" });
owned.name = "";
`
    },
    {
      filename: "no_illegal_mutations_rest_param_array_is_owned.ts",
      code: `
${prelude}
function resetUsers(...users: (User | null)[]) {
  users[0] = null;
}
`
    },
    {
      filename: "no_illegal_mutations_rest_param_items_mu_annotated.ts",
      code: `
${prelude}
function resetUsers(...users: /*mu*/User[]) {
  for (const user of users) {
    user.name = "";
  }
  users[0].name = "";
}
`
    },
    {
      filename: "no_illegal_mutations_context_key_mu_wrapper.ts",
      code: `
${prelude}
const USER = ContextKey<User>();
function resetContextKey() {
  const user = fromContext(MU(USER));
  user.name = "";
}
function resetContextKeyParam(user = fromContext(MU(USER))) {
  user.name = "";
}
`
    },
    {
      filename: "no_illegal_mutations_runtime_mu_inline.ts",
      code: `
${prelude}
function resetMuAnnot(pack: { mu: User }) {
  const { mu: user } = pack;
  user.name = "";
}
function resetMuAnnotDe({ mu: user }: { mu: User }) {
  user.name = "";
}
function resetMuObj(pack: { mu: { user: User } }) {
  const { mu: { user } } = pack;
  user.name = "";
}
function resetMuTypeB({ mu: { user }, count }: mu<{ user: User }> & { count: number }) {
  void count;
  user.name = "";
}
`
    },
    {
      filename: "no_illegal_mutations_tuple_pack_mu_index.ts",
      code: `
type User = { name: string; location: { street: string } };
function resetTuplePackArray([users, count]: [/*mu:0*/User[], number]) {
  users[0] = { name: "kermit", location: { street: "log" } };
  users[0].name = "";
}
`
    },
    {
      filename: "no_illegal_mutations_accessed_inherits_root_mutability_valid.ts",
      code: `
${prelude}
type UserB = {
  name: string;
  getLastUser(): v<UserB>;
};
function caseComplex(
  /*mu*/mu_filter: () => v<UserB>[],
  /*mu*/mu_borrowedUser: UserB
) {
  const user: UserB = { name: "kermit", getLastUser() { return v(this); } };
  const lastUser = user.getLastUser();
  lastUser.name = "";

  const mu_filtered = mu_filter();
  mu_filtered[0] = v(user);
  mu_filtered[0].name = "";

  const last = mu_borrowedUser.getLastUser();
  last.name = "";
}
`
    }
  ],
  invalid: [
    {
      filename: "no_illegal_mutations_param.ts",
      code: `
${prelude}
function reset(user: User) {
  user.name = "";
}
function resetUnknown(/*um*/user: User) {
  user.name = "";
}
`,
      errors: [
        {
          messageId: "disallowedMutation",
          data: { reference: "user" }
        },
        {
          messageId: "disallowedUnknownMutabilityMutation",
          data: { reference: "user" }
        }
      ]
    },
    {
      filename: fixtureImportConsumerFile,
      code: `
import { singleton, /*mu*/muSingleton } from "./borrow-import-provider";

singleton.count = 1;
muSingleton.count = 1;
`,
      errors: [
        {
          messageId: "disallowedMutation",
          data: { reference: "singleton" }
        }
      ]
    },
    {
      filename: "no_illegal_mutations_accessor.ts",
      code: `
${prelude}
const userBase = { name: "kermit" };
function getUser() {
  return v(userBase);
}
function filter() {
  return [v(userBase)] as v<User>[];
}

const user = getUser();
user.name = "";

const filtered = filter();
filtered[0].name = "";
`,
      errors: [
        {
          messageId: "disallowedMutation",
          data: { reference: "user" }
        },
        {
          messageId: "disallowedMutation",
          data: { reference: "filtered[0]" },
          line: 25,
          column: 1,
          endLine: 25,
          endColumn: 12
        }
      ]
    },
    {
      filename: "no_illegal_mutations_rest_param_items_are_borrowed.ts",
      code: `
${prelude}
function resetUsers(...users: User[]) {
  for (const user of users) {
    user.name = "";
  }
  users[0].name = "";
}
`,
      errors: [
        {
          messageId: "disallowedMutationFromRestParameters",
          data: { origin: "users" }
        },
        {
          messageId: "disallowedMutationFromRestParameters",
          data: { origin: "users" }
        }
      ]
    },
    {
      filename: "no_illegal_mutations_parameter_pack.ts",
      code: `
${prelude}
function resetPack(pack: { user: User }) {
  const { user } = pack;
  user.name = "";
}
function resetPackUm(pack: { /*um*/user: User }) {
  const { user } = pack;
  user.name = "";
}
`,
      errors: [
        {
          messageId: "disallowedMutationFromBorrowedSource",
          data: { origin: "pack", sourceMutability: "unannotated" }
        },
        {
          messageId: "disallowedUnknownMutabilityMutation",
          data: { reference: "user" }
        }
      ]
    },
    {
      filename: "no_illegal_mutations_parameter_pack_with_nested_annotation.ts",
      code: `
${prelude}
function resetPack(pack: { user: User, /*mu*/count: { value: number } }) {
  const { user, count } = pack;
  void count;
  user.name = "";
}
`,
      errors: [
        {
          messageId: "disallowedMutation",
          data: { reference: "user" }
        }
      ]
    },
    {
      filename: "no_illegal_mutations_tuple_pack_array.ts",
      code: `
type User = { name: string };
type LocationUser = User & { location: { street: string } };
function resetTuplePackArray([users, count]: [LocationUser[], number]) {
  users[0] = { name: "kermit", location: { street: "log" } };
  users[0].name = "";
}
`,
      errors: [
        {
          messageId: "disallowedMutation",
          data: { reference: "users" }
        },
        {
          messageId: "disallowedMutation",
          data: { reference: "users" }
        }
      ]
    },
    {
      filename: "no_illegal_mutations_context_key_unannotated_and_noninline.ts",
      code: `
${prelude}
const USER = ContextKey<User>();
function resetContextKey() {
  const user = fromContext(USER);
  user.name = "";
}
function resetContextKeyNonInline() {
  const key = MU(USER);
  const user = fromContext(key);
  user.name = "";
}
`,
      errors: [
        {
          messageId: "disallowedMutation",
          data: { reference: "user" }
        },
        {
          messageId: "disallowedMutation",
          data: { reference: "user" }
        }
      ]
    },
    {
      filename: "no_illegal_mutations_runtime_mu_noninline.ts",
      code: `
${prelude}
type Pack = { mu: User };
function resetMuAnnot(pack: Pack) {
  const { mu: user } = pack;
  user.name = "";
}
`,
      errors: [
        {
          messageId: "disallowedMutationFromBorrowedSource",
          data: { origin: "pack", sourceMutability: "unannotated" }
        }
      ]
    },
    {
      filename: "no_illegal_mutations_runtime_mu_noninline_alias.ts",
      code: `
${prelude}
type PackMuType = mu<{ user: User }> & { count: number };
function resetMuTypeB({ mu: { user }, count }: PackMuType) {
  void count;
  user.name = "";
}
`,
      errors: [
        {
          messageId: "disallowedMutation",
          data: { reference: "user" }
        }
      ]
    },
    {
      filename: "no_illegal_mutations_tuple_pack_item_mu.ts",
      code: `
type User = { name: string; location: { street: string } };
function resetTuplePackItem([users, count]: [/*mu*/User[], number]) {
  users[0] = { name: "kermit", location: { street: "log" } };
  users[0].name = "";
}
`,
      errors: [
        {
          messageId: "disallowedMutation",
          data: { reference: "users" }
        }
      ]
    },
    {
      filename: "no_illegal_mutations_accessed_inherits_root_mutability_invalid.ts",
      code: `
${prelude}
type UserB = {
  name: string;
  getLastUser(): v<UserB>;
};
function caseComplex(
  filter: () => v<UserB>[],
  r_borrowedUser: UserB
) {
  const filtered = filter();
  filtered[0] = v(r_borrowedUser);
  filtered[0].name = "";

  const rlast = r_borrowedUser.getLastUser();
  rlast.name = "";
}
`,
      errors: [
        {
          messageId: "disallowedMutationFromBorrowedSource",
          data: { origin: "filter", sourceMutability: "unannotated" }
        },
        {
          messageId: "disallowedMutationFromBorrowedSource",
          data: { origin: "r_borrowedUser", sourceMutability: "unannotated" }
        }
      ]
    }
  ]
});
