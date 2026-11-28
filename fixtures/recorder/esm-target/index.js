// No getters on Counter: the recorder marks getter reads "not provable yet".
export class Counter {
  #sum;

  constructor(start = 0) {
    this.#sum = start;
  }

  add(n) {
    this.#sum += n;
    return this.#sum;
  }

  total() {
    return this.#sum;
  }
}

export async function makeCounter(start) {
  await new Promise((resolve) => setTimeout(resolve, 10));
  return new Counter(start);
}

export function* countTo(n) {
  for (let i = 1; i <= n; i += 1) {
    yield i;
  }
}

export default function greet(name) {
  return `Hello, ${name}`;
}
