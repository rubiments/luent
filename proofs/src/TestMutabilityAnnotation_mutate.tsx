import { fromContext, ContextKey, MU, FromTag } from 'luent'

// Case: mutable and read-only imports
import { /*mu*/singleton, userSingleton } from './TestMutabilityAnnotationExport'

singleton.count = 0 // ✅
userSingleton.name = '' // ⚠️ warning(userSingleton): Cannot mutate unannotated borrowed object 'userSingleton'.


type User = { name: string, location: { street: string } }

type mu<T extends object> = HasUndefinedValue<T> extends true ? MuOr<T> : { mu: T }

type MuOr<T> = { mu?: T } &
{ [K in keyof T as T[K] extends undefined ? never : K]: v<T[K]> } &
{ [K in keyof T as T[K] extends undefined ? K : never]?: v<T[K]> }

type HasUndefinedValue<T extends object> =
  { [K in keyof T]-?: undefined extends T[K] ? true : never }[keyof T] extends never
  ? false
  : true

const USER = ContextKey<User>()

const user = { name: 'kermit', location: { street: 'bayou' } }

type v<T> = T & { '~borrowed'?: true }

function v<T>(value: T): T extends object ? v<T> : T {
  return value as T extends object ? v<T> : T;
}

function getUser() {
  return v(user)
}

function getUserKit() {
  return { user: v(user) }
}



class UserB {
  resetC: undefined | ((/*mu:this*/) => void)
  constructor(public name: string) { }
  reset(/*mu:this*/) {
    this.name = ""
  }
  resetB(/*mu*/this: UserB) {
    this.name = ""
  }

  nested = new UserB('nested')

  users: User[] = []

  getLastUser() {
    return v(this.users.at(-1));
  }
}


// Case: Types of mutations
function case_mutations() {
  function foo(user: UserB, count: { value: number }) {
    const NAME = 'name'

    user.name = "kermit"; // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
    user['name'] = "kermit"; // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
    user[NAME] = "kermit"; // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
    user.name &&= '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
    user.name ||= '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
    user.name ??= '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.

    count.value++; // ⚠️ warning(count): Cannot mutate unannotated borrowed object 'count'.
    count.value-- // ⚠️ warning(count): Cannot mutate unannotated borrowed object 'count'.
    ++count.value; // ⚠️ warning(count): Cannot mutate unannotated borrowed object 'count'.
    --count.value; // ⚠️ warning(count): Cannot mutate unannotated borrowed object 'count'.
    count.value += 1 // ⚠️ warning(count): Cannot mutate unannotated borrowed object 'count'.
    count.value -= 1 // ⚠️ warning(count): Cannot mutate unannotated borrowed object 'count'.
    count.value &&= 1 // ⚠️ warning(count): Cannot mutate unannotated borrowed object 'count'.
    count.value ||= 1 // ⚠️ warning(count): Cannot mutate unannotated borrowed object 'count'.
    count.value ??= 1 // ⚠️ warning(count): Cannot mutate unannotated borrowed object 'count'.

    reset(/*mu*/user) // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
    store(/*um*/user) // ⚠️ warning(user): Cannot escape unannotated borrowed object 'user'.

    user.reset() // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
    user.resetB() // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
    user.resetC?.() // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.

    user.nested.reset() // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
    user.nested.resetB() // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
    user.nested.resetC?.() // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
  }
  function reset(/*mu*/user: UserB) {
    user.name = "" // ✅
  }
  function store(/*um*/user: UserB) {

  }
}


// Case: Mutable owned object
function case_declareAnnot_mutableOwned() {

  // object literal
  function resetOwnedLiteral() {
    const user = { name: 'kermit', location: { street: 'swamp' } }
    user.name = '' // ✅
    user.location.street = ''  // ✅

    const loc = user.location
    loc.street = "" // ✅

    const l = loc
    l.street = "" // ✅

    const { location } = user
    location.street = "" // ✅

  }

  // array literal
  function setOwnedLiteralArray() {
    const users = [{ name: 'kermit' }]
    users[0] = { name: 'kermit' } // ✅
    users[0].name = '' // ✅
  }

  // rest parameters array is mutable owned object, but its items are borrowed
  function resetUsers(...users: (User | null)[]) {
    users[0] = null // ✅
  }

  function resetOwnedInstance() {
    const user = new UserB('kermit')
    user.name = '' // ✅
  }

  function resetFactoryObjVAccessorParams(
    makeUser: (name: string) => User,
    getUser: () => v<User>
  ) {
    const ownedUser = makeUser('kermit')
    const borrowedUser = getUser()

    ownedUser.name = '' // ✅
    borrowedUser.name = '' // ⚠️ warning(borrowedUser): Cannot mutate unannotated borrowed object 'borrowedUser'.
  }

  function makeUser(name: string) {
    return { name }
  }

  const user = { name: 'robin' }
  function getUser() {
    return v(user)
  }

  function resetFactoryObjVAccessor() {
    const ownedUser = makeUser('kermit')
    const borrowedUser = getUser()

    ownedUser.name = '' // ✅
    borrowedUser.name = '' // ⚠️ warning(borrowedUser): Cannot mutate unannotated borrowed object 'borrowedUser'.
  }
}

const userA = { name: 'kermit' }


// Case: Mutable owned object: Outer scopes
function case_declareAnnot_mutableOwned_outerscopes() {
  const userB = { name: 'kermit' }

  // object literal
  function resetOwnedLiteral() {
    const user = { name: 'kermit', location: { street: 'swamp' } }

    function reset() {
      user.name = '' // ✅
      user.location.street = '' // ✅
      userA.name = '' // ✅
      userB.name = '' // ✅
    }
  }

  function resetOwnedLiteralB() {
    const user = { name: 'kermit' }

    const reset = () => {
      user.name = '' // ✅
    }
  }


  function resetOwnedLiteralC() {
    const user = { name: 'kermit' }

    const obj = {
      reset: () => {
        user.name = '' // ✅
      },
      reset2() {
        user.name = '' // ✅
      }
    }
  }

  // array literal
  function setOwnedLiteralArray() {
    const users = [{ name: 'kermit' }]

    function reset() {
      users[0] = { name: 'kermit' } // ✅
      users[0].name = '' // ✅
    }
  }

  // rest parameters array is mutable owned object, but its items are borrowed
  function resetUsers(...users: (User | null)[]) {
    function reset() {
      users[0] = null // ✅
    }
  }

  function resetOwnedInstance() {
    const user = new UserB('kermit')
    function reset() {
      user.name = '' // ✅
    }
  }

  function resetFactoryObjVAccessorParams(
    makeUser: (name: string) => User,
    getUser: () => v<User>
  ) {
    const ownedUser = makeUser('kermit')
    const borrowedUser = getUser()
    function reset() {
      ownedUser.name = '' // ✅
      borrowedUser.name = '' // ⚠️ warning(borrowedUser): Cannot mutate unannotated borrowed object 'borrowedUser'.
    }
  }

  function makeUser(name: string) {
    return { name }
  }

  const user = { name: 'robin' }
  function getUser() {
    return v(user)
  }

  function resetFactoryObjVAccessor() {
    const ownedUser = makeUser('kermit')
    const borrowedUser = getUser()
    function reset() {
      ownedUser.name = '' // ✅
      borrowedUser.name = '' // ⚠️ warning(borrowedUser): Cannot mutate unannotated borrowed object 'borrowedUser'.
    }
  }
}

// Case: Readonly borrowed object
function case_declareAnnot_readonlyBorrowed() {

  function reset(user: User) {
    user.name = '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
    user.location.street = '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
  }

  function resetUm(/*um*/user: User) {
    user.name = '' // ⚠️ warning(user): Cannot mutate unknown-mutability borrowed object 'user'.
    user.location.street = '' // ⚠️ warning(user): Cannot mutate unknown-mutability borrowed object 'user'.
  }

  // Parameter
  function resetInvisiblePack(pack: { user: User }) {
    const { user } = pack;
    user.name = '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'pack'.
  }

  // Parameter pack
  function resetPack(pack: { user: User, /*mu*/count: { value: number } }) {
    const { user, count } = pack;
    user.name = '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
  }

  // Parameter pack
  function resetPackUm(pack: { /*um*/user: User }) {
    const { user } = pack;
    user.name = '' // ⚠️ warning(user): Cannot mutate unknown-mutability borrowed object 'user'.
  }


  // Tuple pack: mutable array
  function resetTuplePackArray([users, count]: [User[], number]) {
    users[0] = { name: 'kermit', location: { street: 'log' } } // ⚠️ warning(users): Cannot mutate unannotated borrowed object 'users'.
    users[0].name = '' // ⚠️ warning(users): Cannot mutate unannotated borrowed object 'users'.
  }


  // Rest parameters
  function resetUsers(...users: User[]) {
    for (const user of users) {
      user.name = '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object from rest paramters 'users'.
    }
    users[0].name = '' // ⚠️ warning(users): Cannot mutate unannotated borrowed object from rest paramters 'users'.
  }


  // optional mu: mu<{ key?: Type }>
  function resetMuObjOpt({ mu, user }: mu<{ user?: User }>) {
    if (user) {
      console.log('user', user.name)
      user.name = '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
    }
    if (mu?.user) {
      mu.user.name = "" // ✅
    }
  }


  // Runtime annotation with de-flattening type utility

  // Annotation syntax: Helper<{ 'mu:key': value, 'mu:key2': value2 }>
  // - where helper transforms T into { mu: { key: value, key2: value } }

  // optional mu
  function resetSetup(setup: FromTag<{
    'mu:user'?: User
  }>) {
    const { mu, user } = setup
    if (mu.user) {
      mu.user.name = '' // ✅
    }
    if (user) {
      console.log('user', user.name)
      user.name = '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
    }
  }


  // Context entry variable declaration via context key
  // - where KEY is branded { '~context-key': true }
  function resetContextKey() {
    const user = fromContext(USER)
    user.name = '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
  }

  function resetContextKeyParam(user = fromContext(USER)) {
    user.name = '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
  }


  // Accessor
  function resetAccessor() {
    const user = getUser();
    user.name = '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
  }

  function resetAccessorDestructure() {
    const { user } = getUserKit();
    user.name = '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
  }

  async function resetDynamicImport() {
    const { singleton } = await import('./TestMutabilityAnnotationExport')
    singleton.count = 0; // ⚠️ warning(singleton): Cannot mutate unannotated borrowed object 'singleton'.
  }

}

// Case: Mutable borrowed object: All annotation syntaxes
function case_declareAnnot_mutableBorrowed() {

  // Annotation syntax: /*mu*/
  function reset(/*mu*/user: User) {
    user.name = '' // ✅
    user.location.street = '' // ✅
  }


  // Parameter pack
  // Annotation syntax: /*mu*/
  function resetPack(pack: {/*mu*/user: User }) {
    const { user } = pack;
    user.name = '' // ✅
  }


  // Tuple pack: mutable array
  function resetTuplePackArray([users, count]: [/*mu:0*/User[], number]) {
    users[0] = { name: 'kermit', location: { street: 'log' } } // ✅
    users[0].name = '' // ✅
  }

  // Tuple pack: array with mutable items
  function resetTuplePackItem([users, count]: [/*mu*/User[], number]) {
    users[0] = { name: 'kermit', location: { street: 'log' } } // ⚠️ warning(users): Cannot mutate unannotated borrowed object 'users'.
    users[0].name = '' // ✅
  }

  // Rest parameters
  function resetUsers(...users: /*mu*/User[]) {
    for (const user of users) {
      user.name = '' // ✅
    }
    users[0].name = '' // ✅
  }

  function resetUsersNull2(...users: /*mu*/(User | null)[]) {
    users[0] = null // ✅
  }

  // Runtime annotation

  // Annotation syntax: { mu: Type, ... } // type annotation
  function resetMuAnnot(pack: { mu: User }) {
    const { mu: user } = pack

    user.name = '' // ✅
  }

  // Annotation syntax: { mu: Type, ... } // type annotation
  function resetMuAnnotDe({ mu: user }: { mu: User }) {
    user.name = '' // ✅
  }

  // Annotation syntax: { mu: { ... }, ... } // type annotation
  function resetMuObj(pack: { mu: { user: User } }) {
    const { mu: { user } } = pack
    user.name = '' // ✅
  }

  // Annotation syntax: { mu: { ... }, ... } // type annotation
  function resetMuObjDestructure({ mu: { user }, count }: { mu: { user: User }, count: number }) {
    user.name = '' // ✅
  }



  // Runtime annotation with type utility

  // Annotation syntax: mu<{ ... }>
  function resetMuType(pack: mu<{ user: User }> & { count: number }) {
    const { mu: { user }, count } = pack
    user.name = '' // ✅
  }

  // Annotation syntax: mu<{ ... }>
  function resetMuTypeB({ mu: { user }, count }: mu<{ user: User }> & { count: number }) {
    user.name = '' // ✅
  }

  // Annotation syntax: mu<{ ... }>
  function resetMuObjOpt({ mu, user }: mu<{ user?: User }>) {
    if (user) console.log('user', user.name)
    if (mu?.user) {
      mu.user.name = "" // ✅
    }
  }


  // Runtime annotation with de-flattening type utility

  // Annotation syntax: Helper<{ 'mu:key': value, 'mu:key2': value2 }>
  // - where helper transforms T into { mu: { key: value, key2: value } }
  function resetSetup(setup: FromTag<{
    'mu:user': User,
    count: { value: number }
  }>) {
    const { mu: { user }, count } = setup
    user.name = '' // ✅
    count.value = 1 // ⚠️ warning(count): Cannot mutate unannotated borrowed object 'count'.
  }

  // optional mu
  function resetSetupOpt(setup: FromTag<{
    'mu:user'?: User
    'mu:count': { value: number }
  }>) {
    const { mu, user } = setup

    mu.count.value++ // ✅
    if (mu.user) {
      mu.user.name = '' // ✅
    }
    else if (user) {
      console.log('user', user.name)
    }
  }


  // Context entry variable declaration via context key
  // Annotation syntax: MU(KEY) 
  // - where KEY is branded { '~context-key': true }
  // - MU(KEY) is passed into a function that returns a value.
  function resetContextKey() {
    const user = fromContext(MU(USER))
    user.name = '' // ✅
  }

  function resetContextKeyParam(user = fromContext(MU(USER))) {
    user.name = '' // ✅
  }


  // Accessor
  // Annotation syntax: /*mu*/
  function resetAccessor() {
    const /*mu*/user = getUser();
    user.name = '' // ✅
  }

  // Annotation syntax: /*mu*/
  function resetAccessorDestructure() {
    const { /*mu*/user } = getUserKit();
    user.name = '' // ✅
  }

  async function resetDynamicImport() {
    const { /*mu*/singleton } = await import('./TestMutabilityAnnotationExport')
    singleton.count = 0; // ✅
  }

}

function case_declareAnnot_mutableBorrowedNestedMutations(
  /*mu*/user: User,
  isX: () => boolean,
  isY: () => boolean
) {
  function reset() {
    return function resetNested() {
      if (isX()) {
        user.name = 'X' // ✅
        user.location.street = '' // ✅
      }
      else if (isY()) {
        user.name = 'Y' // ✅
      }
      else {
        user.name = 'X' // ✅
      }
    }
  }
}

// Case: Mutable: Annotations are only valid inline with the declaration
function case_declareAnnot_mutable_noninline() {

  type Pack = {/*mu*/user: User }
  type PackMu = { mu: { user: User } }
  type PackMuType = mu<{ user: User }> & { count: number }
  type PackMuOr = mu<{ user?: User }>

  // Parameter pack
  function resetPack(pack: Pack) {
    const { user } = pack;
    user.name = '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
  }

  // Runtime annotation

  function resetMuObj(pack: PackMu) {
    const { mu: { user } } = pack
    user.name = '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
  }

  function resetMuType(pack: PackMuType) {
    const { mu: { user }, count } = pack
    user.name = '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
  }

  function resetMuObjOpt({ mu, user }: PackMuOr) {
    if (user) console.log('user', user.name)
    if (mu?.user) {
      mu.user.name = "" // ⚠️ warning(mu): Cannot mutate unannotated borrowed object 'mu'.
    }
  }

  type Setup = FromTag<{
    'mu:user': User
  }>

  // Annotation syntax: Helper<{ 'mu:key': value, 'mu:key2': value2 }>
  // - where helper transforms T into { mu: { key: value, key2: value } }
  function resetSetup(setup: Setup) {
    const { mu: { user } } = setup
    user.name = '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
  }

  // Context entry variable declaration via context key
  // Annotation syntax: MU(KEY) 
  // - where KEY is branded { '~context-key': true }
  // - MU(KEY) is passed into a function that returns a value.
  function resetContextKey() {
    const key = MU(USER)
    const user = fromContext(key)
    user.name = '' // ⚠️ warning(user): Cannot mutate unannotated borrowed object 'user'.
  }
}

// Case: complex mutability: accessor callbacks v<>
// This examples uses borrowed objects from function parameters
// but same rules apply to borrowed objects from accessors, context key declarations, import statements

function case_complex_mutable_borrowed(
  filter: () => v<UserB>[],
  /*mu*/mu_filter: () => v<UserB>[], // accessors can be annotated
  /*mu*/mu_borrowedUser: UserB,
  r_borrowedUser: UserB
) {
  const user = new UserB('kermit') // owned object

  const lastUser = user.getLastUser() // borrowed object inherits mutability from owned object
  if (lastUser)
    lastUser.name = '' // ✅

  const filtered = filter() // owned array of borrowed useres
  filtered[0] = v(new UserB('')) // ✅ // NOTE: this is not a declaration boundary
  filtered[0].name = '' // ⚠️ warning(filtered[0]): Cannot mutate unannotated borrowed accessor 'filter'.


  const mu_filtered = mu_filter() // owned array of borrowed useres
  mu_filtered[0] = v(new UserB('')) // ✅ // NOTE: this is not a declaration boundary
  mu_filtered[0].name = '' // ✅ v<UserB> inherits mutability from mu-annotated accessor.


  const last = mu_borrowedUser.getLastUser()
  if (last) {
    last.name = '' // ✅ inherits mutability from mu-annotated borrowed object
  }

  const rlast = r_borrowedUser.getLastUser()
  if (rlast) {
    rlast.name = '' // ⚠️ warning(rlast): Cannot mutate unannotated borrowed object 'r_borrowedUser'.
  }
}


function getKit(): {
  filter: () => v<UserB>[],
  mu_filter: () => v<UserB>[], // accessors can be annotated
  mu_borrowedUser: UserB,
  r_borrowedUser: UserB
} {
  return {
    filter: () => [],
    mu_filter: () => [], // accessors can be annotated
    mu_borrowedUser: v(new UserB('hi')),
    r_borrowedUser: v(new UserB('bye'))
  }
}

function case_complex_mutable_borrowed_accessor(
) {
  const user = new UserB('kermit') // owned object

  const { filter, /*mu*/mu_filter, /*mu*/mu_borrowedUser, r_borrowedUser } = getKit()

  const lastUser = user.getLastUser() // borrowed object inherits mutability from owned object
  if (lastUser)
    lastUser.name = '' // ✅

  const filtered = filter() // owned array of borrowed useres
  filtered[0] = v(new UserB('')) // ✅ // NOTE: this is not a declaration boundary
  filtered[0].name = '' // ⚠️ warning(filtered[0]): Cannot mutate unannotated borrowed accessor 'filter'.


  const mu_filtered = mu_filter() // owned array of borrowed useres
  mu_filtered[0] = v(new UserB('')) // ✅ // NOTE: this is not a declaration boundary
  mu_filtered[0].name = '' // ✅ v<UserB> inherits mutability from mu-annotated accessor.


  const last = mu_borrowedUser.getLastUser()
  if (last) {
    last.name = '' // ✅ inherits mutability from mu-annotated borrowed object
  }

  const rlast = r_borrowedUser.getLastUser()
  if (rlast) {
    rlast.name = '' // ⚠️ warning(rlast): Cannot mutate unannotated borrowed object 'r_borrowedUser'.
  }
}


function getFilter(): () => v<UserB>[] {
  return () => []
}

function $mu_filter(): () => v<UserB>[] {
  return () => []
}

function $mu_borrowedUser() {
  return v(new UserB('hi'))
}
function $ru_borrowedUser() {
  return v(new UserB('hi'))
}

function case_complex_mutable_borrowed_accessorB(
) {
  const user = new UserB('kermit') // owned object

  const filter = getFilter()
  const /*mu*/mu_filter = $mu_filter()
  const /*mu*/mu_borrowedUser = $mu_borrowedUser()
  const r_borrowedUser = $ru_borrowedUser()

  const lastUser = user.getLastUser() // borrowed object inherits mutability from owned object
  if (lastUser)
    lastUser.name = '' // ✅

  const filtered = filter() // owned array of borrowed useres
  filtered[0] = new UserB('')
  filtered[0].name = '' // ⚠️ warning(filtered[0]): Cannot mutate unannotated borrowed accessor 'filter'.


  const mu_filtered = mu_filter() // owned array of borrowed useres
  mu_filtered[0] = new UserB('')
  mu_filtered[0].name = '' // ✅ v<UserB> inherits mutability from mu-annotated accessor.


  const last = mu_borrowedUser.getLastUser()
  if (last) {
    last.name = '' // ✅ inherits mutability from mu-annotated borrowed object
  }

  const rlast = r_borrowedUser.getLastUser()
  if (rlast) {
    rlast.name = '' // ⚠️ warning(rlast): Cannot mutate unannotated borrowed object 'r_borrowedUser'.
  }
}

// [] optional mu
// [] FromTag<>
// [] complex v<> returns