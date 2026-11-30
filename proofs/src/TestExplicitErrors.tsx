class MessageError extends Error {

}

class OtherError extends Error {
  // name = 'OtherError' as const
}

let something: null | string = null;

function getSomething() {
  if (something === null)
    return new MessageError('oops')
  else if (something.startsWith('~'))
    return new OtherError('Ack')
  return something;
}

function thrown<T>(error: T): { '~thrown': T } {
  return { '~thrown': error }
}

function doSomething() {
  const something = getSomething()
  if (erred(something)) return something;
  console.log(something)
  return something;
}

function reply() {
  const [something, error] = sift(doSomething)
  if (error) {
    if (error instanceof MessageError) {
      console.error(error.message)
      return 'nothing';
    }
    return error;
  }
  return something;
}

function repli() {
  try {
    return doSomething()
  }
  catch (error) {
    if (error instanceof MessageError) {
      console.error(error.message)
      return 'nothing'
    }
  }
}

function sift<T>(fn: () => T): [Exclude<T, Error>, Exclude<T, T extends Error ? never : T>] {
  const result = fn()
  return [result, result]
}

function replo() {
  const something = try_(doSomething)
    .catch([[MessageError, error => {
      console.error(error.message)
    }]])
  if (erred(something)) return never(something);
  return something;
}

const fooBar = func(() => {
  const a = doSomething()
  if (erred(a)) return never(a)
  return a;
})
  .catch(error => {

  })

function func(cb: Function) {
  return {
    catch(handlerError: [Error, Function][]) {

    }
  }
}

function try_<T>(fn: () => T) {
  const result = fn()
  return {
    catch(handleError: [any, ((error: T) => any)][]) {
      if (result instanceof Error) {
        return result
      }
      return result
    }
  }
}


function erred(value: any) {
  return value instanceof Error;
}


function never<T>(error: T): T { return error }



