/**
 * Whether the SPDX expression `expression` can be satisfied with licences from
 * `allowed`: one side of an `OR`, both sides of an `AND`. `X WITH Y` counts as
 * one licence, listed under that whole name. An expression that does not parse
 * is not satisfied.
 */
export function isAllowed(
  expression: string,
  allowed: readonly string[],
): boolean {
  const tokens = expression.match(/[()]|[^\s()]+/g) ?? [];
  let position = 0;

  // Each level parses its whole extent before combining, so a satisfied left
  // side never leaves the right side unread.
  function either(): boolean {
    let satisfied = both();
    while (tokens[position] === 'OR') {
      position += 1;
      const right = both();
      satisfied = satisfied || right;
    }
    return satisfied;
  }

  function both(): boolean {
    let satisfied = single();
    while (tokens[position] === 'AND') {
      position += 1;
      const right = single();
      satisfied = satisfied && right;
    }
    return satisfied;
  }

  function single(): boolean {
    const token = tokens[position];
    position += 1;
    if (token === '(') {
      const satisfied = either();
      const closed = tokens[position] === ')';
      position += 1;
      return satisfied && closed;
    }
    if (tokens[position] === 'WITH') {
      const exception = tokens[position + 1];
      position += 2;
      return allowed.includes(`${token} WITH ${exception}`);
    }
    return token !== undefined && allowed.includes(token);
  }

  const satisfied = either();
  return satisfied && position === tokens.length;
}
