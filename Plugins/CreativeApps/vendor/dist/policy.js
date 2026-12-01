function globToRegex(glob) {
    let pattern = "^";
    for (const char of glob) {
        if (char === "*")
            pattern += ".*";
        else if (char === "?")
            pattern += ".";
        else
            pattern += char.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
    }
    return new RegExp(pattern + "$");
}
function matches(name, patterns) {
    return !!patterns?.some((pattern) => globToRegex(pattern).test(name));
}
export function toolAllowed(name, policy) {
    if (matches(name, policy.deny))
        return false;
    if (policy.allow && policy.allow.length > 0)
        return matches(name, policy.allow);
    return policy.default === "allow";
}
//# sourceMappingURL=policy.js.map