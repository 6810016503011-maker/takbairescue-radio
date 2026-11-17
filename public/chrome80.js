/* Methods the Chrome 80 radio build still calls. Chrome 83 on the rescue phones does not have them. */
(function () {
  if (!String.prototype.replaceAll) {
    String.prototype.replaceAll = function (search, replacement) {
      var text = String(this);
      if (search instanceof RegExp) {
        if (!search.global) throw new TypeError("replaceAll must be called with a global RegExp");
        return text.replace(search, replacement);
      }
      var needle = String(search);
      if (typeof replacement === "function") {
        var out = "";
        var from = 0;
        var found = text.indexOf(needle);
        while (found !== -1) {
          out += text.slice(from, found);
          out += String(replacement(needle, found, text));
          from = found + needle.length;
          if (needle.length === 0) found = from >= text.length ? -1 : from;
          else found = text.indexOf(needle, from);
        }
        return out + text.slice(from);
      }
      return text.split(needle).join(replacement == null ? "undefined" : String(replacement));
    };
  }
  if (!Object.hasOwn) {
    Object.hasOwn = function (object, key) {
      return Object.prototype.hasOwnProperty.call(object, key);
    };
  }
  if (typeof WeakRef !== "function") {
    self.WeakRef = function WeakRef(value) {
      this.deref = function () {
        return value;
      };
    };
  }
  if (typeof AggregateError !== "function") {
    self.AggregateError = function AggregateError(errors, message) {
      var error = new Error(message);
      error.name = "AggregateError";
      error.errors = errors;
      return error;
    };
  }
  if (typeof structuredClone !== "function") {
    self.structuredClone = function (value) {
      return JSON.parse(JSON.stringify(value));
    };
  }
  var cryptoObject = self.crypto;
  if (cryptoObject && typeof cryptoObject.randomUUID !== "function") {
    cryptoObject.randomUUID = function () {
      var bytes = cryptoObject.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 15) | 64;
      bytes[8] = (bytes[8] & 63) | 128;
      var hex = "";
      for (var index = 0; index < bytes.length; index += 1) {
        hex += (bytes[index] + 256).toString(16).slice(1);
      }
      return (
        hex.slice(0, 8) +
        "-" +
        hex.slice(8, 12) +
        "-" +
        hex.slice(12, 16) +
        "-" +
        hex.slice(16, 20) +
        "-" +
        hex.slice(20)
      );
    };
  }
})();
