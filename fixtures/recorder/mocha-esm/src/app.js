import greet, { Counter, countTo, makeCounter } from "lich-fixture-target";

export function addThenTotal() {
  const counter = new Counter(1);
  const sum = counter.add(2);
  return { sum, total: counter.total() };
}

export async function addToMadeCounter() {
  const counter = await makeCounter(5);
  return counter.add(1);
}

export function countToThree() {
  return [...countTo(3)];
}

export function hello(name) {
  return greet(name);
}
