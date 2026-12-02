function checkValue(schema, value, path, depth) {
  if (!schema || typeof schema !== 'object' || depth > 12) return `${path} has an invalid schema`;
  if (schema.type === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return `${path} must be an object`;
    const properties = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
    for (const key of schema.required || []) {
      if (!Object.hasOwn(value, key)) return `${path}.${key} is required`;
    }
    if (schema.additionalProperties === false) {
      const unknown = Object.keys(value).find(key => !Object.hasOwn(properties, key));
      if (unknown) return `${path} contains an unrecognized field`;
    }
    for (const [key, childSchema] of Object.entries(properties)) {
      if (Object.hasOwn(value, key)) {
        const issue = checkValue(childSchema, value[key], `${path}.${key}`, depth + 1);
        if (issue) return issue;
      }
    }
  } else if (schema.type === 'array') {
    if (!Array.isArray(value)) return `${path} must be an array`;
    if (Number.isInteger(schema.minItems) && value.length < schema.minItems) return `${path} has too few items`;
    if (Number.isInteger(schema.maxItems) && value.length > schema.maxItems) return `${path} has too many items`;
    if (schema.items) {
      for (let index = 0; index < value.length; index++) {
        const issue = checkValue(schema.items, value[index], `${path}[${index}]`, depth + 1);
        if (issue) return issue;
      }
    }
  } else if (schema.type === 'string') {
    if (typeof value !== 'string') return `${path} must be text`;
    if (Number.isInteger(schema.minLength) && value.length < schema.minLength) return `${path} is too short`;
    if (Number.isInteger(schema.maxLength) && value.length > schema.maxLength) return `${path} is too long`;
  } else if (schema.type === 'integer') {
    if (!Number.isSafeInteger(value)) return `${path} must be a whole number`;
  } else if (schema.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return `${path} must be a number`;
  } else if (schema.type === 'boolean') {
    if (typeof value !== 'boolean') return `${path} must be true or false`;
  } else if (schema.type !== undefined) {
    return `${path} uses an unsupported schema type`;
  }

  if (Array.isArray(schema.enum) && !schema.enum.some(option => Object.is(option, value))) return `${path} has an unsupported value`;
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (typeof schema.minimum === 'number' && value < schema.minimum) return `${path} is below its minimum`;
    if (typeof schema.maximum === 'number' && value > schema.maximum) return `${path} is above its maximum`;
  }
  return null;
}

function validateToolArguments(tool, args) {
  const schema = tool?.function?.parameters;
  if (!schema) return 'the registered tool has no parameter schema';
  return checkValue(schema, args, 'arguments', 0);
}

function prepareToolCalls(toolCalls, tools, toolPolicy) {
  if (toolCalls.length > 5) throw new Error('GWEN received too many tool calls in one response; no tools were run.');
  const registry = new Map(tools.map(tool => [tool.function?.name, tool]));
  const ids = new Set();
  return toolCalls.map(call => {
    if (!call || (call.type !== undefined && call.type !== 'function') || typeof call.id !== 'string' || !call.id.trim() || call.id.length > 200 || ids.has(call.id)) {
      throw new Error('GWEN received an invalid tool call identifier; no tools were run.');
    }
    ids.add(call.id);
    const name = call.function?.name;
    const definition = registry.get(name);
    if (!toolPolicy[name] || !definition) throw new Error(`GWEN requested an unregistered tool (${String(name || 'unknown')}); it was blocked.`);
    const encoded = call.function?.arguments;
    if (typeof encoded !== 'string' || encoded.length > 16_384) throw new Error(`GWEN received invalid arguments for ${name}; it was blocked.`);
    let args;
    try { args = JSON.parse(encoded); }
    catch { throw new Error('GWEN received invalid tool arguments and stopped safely.'); }
    const issue = validateToolArguments(definition, args);
    if (issue) throw new Error(`GWEN received invalid parameters for ${name}; it was blocked (${issue}).`);
    return { call, name, args };
  });
}

module.exports = { validateToolArguments, prepareToolCalls };
