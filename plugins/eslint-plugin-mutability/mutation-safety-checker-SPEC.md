# Mutation Safety Checker Specification


## 1) Purpose

The mutability safety checker is a boundary-contract system. Its goal is to make mutation intent explicit at module and function boundaries while keeping local mutation ergonomic.


---

## 2) Scope

The checker is concerned with:

- module boundaries (imports/exports)
- function boundaries (parameters/returns)
- contextual input boundaries (providing/accessing contextual input)

The checker is **not** a full mutation/borrow checker for every local expression. It enforces boundary contracts and how those contracts are used in lexical scope.


---

## 3) Lint rule set

### 3.1 Declaration boundary lint rules

- No illegal **mutation** of **granted object**
- No illegal **escape** of **granted object**
- No extraneous **mutability annotations** at **declaration boundary**
- No invalid **mutability annotations** at **declaration boundary**

### 3.2 Invocation boundary lint rules

- No missing **mutability annotations** at **invocation boundary**
- No incompatible **mutability annotations** at **invocation boundary**
- No invalid **mutability annotations** at **invocation boundary**

### 3.3 Exposure boundary lint rules

- No missing granted-value branding


---

## 4) Core model and terminology

### 4.1 Entities

- **Owned object**
  created in current lexical/module scope through 
  - object literal
  - array literal
  - class instantiation
  - an **access declaration boundary** that returns an **object without the granted type brand**
    ```ts
    const user = createUser('Kermit') // access declaration boundary
    ```
    ```ts
    function createUser(name: string) {
      return {
        name
      }
    }
    ```

- **Granted object** 
  an object created in a different lexical/module scope that the current scope has been granted access to through:
  - an **access declaration boundary**
    - object must be typed with the brand `{ "~granted"?: true };`
    - object may be nested in an owned object (see **granting object**)
  - an **input declaration boundary**
    - any object accessed through this boundary is considered a granted object
  - a **granted object**
    - any object nested in a granted object is also considered granted even if it does not have the granted type brand.
  - a **granting object**
    - any **granted-value branded** object nested in an owned object is a granted object
  - the `this` keyword
    - the `this` receiver
    - object may be nested in the `this` receiver

- **Granting object** 
  an **owned object** that contains at least one nested **granted-value branded** object of any depth.

- **Granted object accessor**
  a **granted/granting object** accessor passed into a function through its parameters, whether directly or nested in an object or another granted accessor.

- **Escaped object**
  intentionally stored/passed into unknown lifetime/channel

- **Boundary object**: object that is entering a scope through a **declaration boundary**
  - **Input object**: object that is entering a scope through an **input declaration boundary**
  - **Accessed object**: object entering a scope through an **access declaration boundary**

### 4.2 Boundaries

- **Input declaration boundary**: where inputs enter a function scope
  - via function parameter declarations
  - via variable declaration assigned with the output of a **context accessor** call
- **Access declaration boundary**: where values enter a function scope
  - via import statements
  - via variable declaration assigned with the output of a function call (excluding **context accessors**)
- **Invocation boundary**: where inputs are passed into a function as an argument expression:
  - of a call expression
  - or of a **context provider**
- **Exposure boundary**: where values leave scope or module:
  - via return statements
  - via export statements.

### 4.3 Mutability Annotations

Mutability annotations express permissions related to mutation of granted objects. There are two types of permissions:

- **Mutability**:  
  - permission to be mutated within the current scope
  - also permission to escape the current scope
  - represented by the characters `mu`
- **Escapability**: 
  - permission to escape the current scope, leading to a state of unknown mutability. 
  - represented by the characters `um`

**Deep, referential permissions:**
Permissions apply to the annotated object, its nested objects, as well as any aliases of the object and its nested objects within the current scope. The terms **mutable** and **escapable** also assume deep, referential permissions.

### 4.4 Context boundaries

- **Context key**: A function branded with `{ '~context-key': true }` 
- **Context accessor**: A function that takes in a context key and outputs a value.
- **Context provider**: A call expression or JSX element attribute that receives a **context entry** as its argument or value, either directly or indirectly through nesting.
- **Context entry**: A context key invocation that is inline with:
  - an argument expression
    `provide(USER(user))` `provide(MU(USER)(user))`
  - a JSX attribute value expression
    `<o:context map={[USER(user)]}><App/></o:context>`


---

## 5) Annotation systems

There are two annotation systems:

- **Compile-time annotations**: Compile-time annotations disappear at runtime, and therefore do not affect runtime performance. They are expressed through **comment syntax**.
- **Runtime annotations**: Runtime annotations continue to exist at runtime. This is important for **optional mutability**, where mutability must be determined at runtime. They are expressed through:
  - **annotation property syntax**
  - **context key syntax**

### 5.1 Compatibility rule

These systems are **incompatible**:

- A declaration uses **either** compile-time annotations **or** runtime annotations.
- A single boundary contract must not mix both systems.
- Invocation must match the declaration’s chosen system.
- Mixed usage on the same contract is an error.

This avoids ambiguous precedence and conflicting diagnostics.


---

## 6) Module trust model

### 6.1 Checked modules

- A file is mutability-checked if it is project-owned.
- A `.d.ts` file is mutability-checked only if it has `//@mu-checked` at the top (before any code).

### 6.2 Unchecked modules

- Any `.d.ts` without `//@mu-checked` is **unchecked**.
- Any project-owned file with `//@mu-nocheck` at the top (before any code) is **unchecked**.
- Anything imported from an unchecked module is treated as **any mutability**:
  - mutability annotations are not required
  - checker behavior is analogous to TypeScript `any` for mutability safety

### 6.3 Opt-out marker

- `//@mu-nocheck` explicitly disables mutability checking for a `.ts` file.


---

## 7) Annotation semantics

`mu` and `um` may have syntax variants (see **Annotation syntax**)

### 7.1 At declaration boundaries

- `mu`: **mutability** and **escapability** granted for **boundary object**
- `um`: **escapability** granted for **boundary object** 

### 7.2 At input boundaries
- `mu`: `mu` annotation required on **input object** at invocation
- `um`: `um` annotation required on **input object** at invocation

### 7.3 At invocation boundaries
- `mu`: **mutability** effect for **input object**
- `um`: **unknown mutability** for **input object** due to **escapability**.


---

## 8) Annotation syntax

Annotations are valid only when they:
- are inline with the boundary
- and occupy a valid placement within the boundary

### 8.1 Comment syntax

**Syntax:** `/*mu*/`, `/*um*/`, `/*mu:this*/`
- single-line block comment
- annotation token is sole content
  - `mu`
  - `um`
  - `mu:this`
- no spaces (for example `/* mu */` is invalid)

**Placement at declaration boundary**
- `/*mu*/` and `/*um*/` may prefix
  - variable/parameter
  - rest parameter dots
  - object type property key
  - tuple type element (no need for parentheses since we are annotating the element position, i.e. index, rather than the element type)
    ```ts
    function foo([a, b]: [/*mu*/Aobj, /*mu*/Bobj]) {}
    
    function foo([a, b]: [/*mu*/ Aobj & Apple, /*mu*/ Bobj & Banana]) {}
    
    function foo([a, b]: [/*mu*/{}, /*mu*/{}]) {}
    
    function foo([a, b]: [/*mu*/ {} | null, /*mu*/ {} | null]]) {}
    
    function bar([a, b]: [/*mu*/User[], /*mu*/(Obj | User)[]]) {
    }
    ```
- **Annotating `this`** 
  The `this` receiver may be annotated in one of two ways:
  - If the function explicitly declares a `this` type annotation, the annotation may simply prefix the `this` parameter.
    ```ts
    function resetName(/*mu*/this: User) {
      this.name = ''
    }
    ```	
  - If the function does not declare a `this` type, the `mu:this` annotation must prefix the entire parameter declaration.
    ```ts
    function resetName(/*mu:this*/ placeholder: string = '') {
      this.name = placeholder
    }
    ```
    ```ts
    function resetName(/*mu:this*/) {
      this.name = ''
    }
    ```


**Placement at invocation boundary**
- may prefix:
  - argument expression:
    - variable `f(/*mu*/user)`
    - object-literal `f(/*mu*/{ name: 'kermit' })`
    - array-literal `f(/*mu*/[userA, userB])`
    - call expression `f(/*mu*/getUser())`
  - spread argument operand: `f(/*mu*/...users)`
  - object-literal keys `f({/*mu*/user: user, count: 2})`
  - array-literal elements `f([/*mu*/user, /*mu*/profile])`

### 8.2 Annotation property syntax

An annotation property is a property whose key serves as an annotation to its value. 
- It is valid only at parameter declaration and function invocation boundaries. 
- It must be a direct property of an object parameter/argument, i.e. it may not be deeply nested in the object.

**Syntax at declaration boundary**
- for a single object value: `{ mu: T }`
- for **argument packs**:
  - `mu<{ key: Value }>`
  - `{ 'mu:key': Value }`
- notes
  - where `T`, `key`, and `Value` represent an object, a key, and object type, respectively
  - may be nested in a utility type, e.g. `FromTag<{ 'mu:key': Value }`
  - the containing object may contain other properties besides `mu` and `mu:key`.
  - the containing object must satisfy type `{ mu: T }` or `{ mu?: T }`
  - **optional mutability**: A parameter declaration may express optional mutability through TypeScript’s optional property syntax:
    - for a single object value: `{ mu?: T }`
    - for **argument packs**:
      - `mu<{ key?: Value }>`
      - `{ 'mu:key'?: Value }`

**Syntax at invocation boundary**
- for single object value: `{ mu: obj }`
- for **argument packs**: `{ mu: { key: value } }`
- notes
  - where `obj`, `key`, and `value` represent an object, a key, and object value, respectively
  - the containing object may contain other properties besides `mu` and `mu:key`.
  - the containing object must satisfy type `{ mu: T }`

### 8.3 Context key syntax
Context key annotations are only valid inline with:
- a function invocation’s argument expression
- or JSX tag attribute value expression
	
**Syntax**
- `MU(<KEY>)`
  - where `<KEY>` is a **context key**
  - where `MU` returns a **context key**


---

## 9) Invocation boundary rules

Invocation checks enforce **declared mutability requirements**.

### 9.1 Contract matching

At invocation boundary, **argument annotation** must match the **declared mutability requirement**
- missing required annotation is invalid
- incompatible annotation is invalid (`/*um*/` where `/*mu*/` is required, and vice versa)
- annotating where no mutability is declared is invalid

### 9.2 Declared mutability requirement

- The mutability requirement is based on the function signature from **checked declarations/modules**.
- Functions/function signatures from **unchecked declarations/modules** do not impose any mutability requirement at their invocation boundary. Anything—annotation or no annotation—is valid.
- `fn.apply()`/`fn.call()` invocations derive their mutability requirements from the function signature of the receiving function.

### 9.3 Object-type validity

Invocation annotations are invalid for non-object-typed arguments (for example number/string/boolean/null/undefined/symbol literals and values).

For unions and generics, validity is based on the argument expression:
- annotation is valid when the argument is object-typed for that call
- annotation is invalid when the argument is non-object-typed for that call

### 9.4 Rest and spread correspondence
For rest declarations and spread invocations:
- required mutability on rest element type applies to each supplied element
- spread operand annotation must satisfy the declared rest contract
- missing/incompatible spread annotation is diagnosed at invocation boundary

### 9.5 Callback parameter annotations
- callback with explicit mutability annotations must satisfy the callee’s declared mutability contract
  - `/*um*/` satisfies an `/*mu*/` contract
  - `/*mu*/` does not satisfy an `/*um*/` contract
- callback without explicit mutability annotations infer mutability capabilities 
  ```ts
  foo((/*mu*/user) => { // OK
    user.name = ""
  })
  
  foo((/*um*/user) => { // OK
    _user = user
  })
  
  foo((user) => {
    user.name = "" // OK (mutability inferred)
  })
  
  function foo(callback: (/*mu*/user: User) => void) {
    const user = { name: 'kermit' };
    callback(/*mu*/user)
  }
  ```
  ```ts
  foo((/*mu*/user) => { // X invalid annotation
    user.name = ""
  })
    
  foo((/*um*/user) => { 
    _user = user;
  })
  
  foo((user) => {
    _user = user; // OK (escapability inferred)
  })
    
  function foo(callback: (/*um*/user: User) => void) {
    const user = { name: 'kermit' };
    callback(/*um*/user)
  }
  ```
  ```ts
  foo((/*mu*/user) => { // X invalid annotation
    user.name = ""
  })
    
  foo((/*um*/user) => { // X invalid annotation
    _user = user;
  })
  
  foo((user) => { 
    _user = user; // X illegal escape
  })
    
  function foo(callback: (user: User) => void) {
    const user = { name: 'kermit' };
    callback(user)
  }
  ```


---

## 10) Declaration boundary rules:

### 10.1 Object-type validity
Mutability annotations at declaration boundaries are valid only on values of the following type:
- object types (including class interfaces, functions, arrays and other collections)
- generics that may be object-like
- `any` and `unknown`
- unions that include any of the above types


---

## 11) Illegal mutation rules

The checker enforces mutability rules for module and function scopes. 
- **owned objects** are treated **deeply** and **referentially** **mutable**
- **granted objects** are treated as **deeply** and **referentially** non-**mutable** unless otherwise annotated with `/*mu*/` at its **declaration boundary**, either directly or indirectly through a **granting object**
  - annotation may be inferred if the function is an inline callback and no explicit annotation is provided.

### 11.1 Mutation

Mutation is recognized by:

- assignment/update operators to object properties/elements
- mutability annotations that explicitly declare mutation effects at **invocation boundaries**
- invocation of methods with a  `/*mu:this*/` function signature
- mutability annotations that explicitly declare mutability at **access declaration boundaries** (only applicable to accessors that **originate, directly or indirectly through aliasing or nesting** from an **input declaration boundary**)
  ```tsx
  function foo(/*mu*/getUser: () => v<User>) {
    const { /*mu*/user } = getUser()
  }
  ```


---

## 12) Illegal escape rules

The checker enforces escapability rules for module and function scopes. 
- **owned objects** are treated **deeply** and **referentially** **escapable**
- **granted objects** are treated as **deeply** and **referentially** non-**escapable** unless otherwise annotated with`/*um*/` or `/*mu*/` at its **declaration boundary**, either directly or indirectly through a **granting object**
  - annotation may be inferred if the function is an inline callback and no explicit annotation has been provided

### 12.1 Escape
An escape includes sending a value to a sink that outlives/aliases current reasoning scope (for example unknown storage channels, context/provider channels, long-lived containers, unknown external callbacks)
An escape is recognized by:
- assigning/storing a value (directly or through aliasing/nesting) into a sink that is not proven local to current scope (for example module-level bindings, outer-scope bindings, unknown/granted object properties/elements, and long-lived containers)
- passing a value into a sink that may outlive current scope (for example, pushing into an external array)
- mutability annotations that explicitly declare escape effects at **invocation boundaries** (`/*um*/` or `/*mu*/` on the argument expression)
- `/*um*/` annotations that explicitly declare escapability at **access declaration boundaries** (only applicable to accessors that **originate, directly or indirectly through aliasing or nesting** from an **input declaration boundary**)


---

## 13) Exposure boundary rules:

The checker enforces **granted-value branding** of the following objects:
- Any object that is returned by a function that did not create it
  - objects nested in a branded object do not need to be branded
- Any object exported from a module


---
