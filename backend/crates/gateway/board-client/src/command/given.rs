//! A command's arguments, split into positionals and options and taken
//! out as the command is built.

use std::collections::{BTreeMap, BTreeSet};

use super::{usage_error, CommandUsage};
use crate::BoardCliError;

/// The arguments of one command, split into positionals and options.
pub(super) struct Given {
    positionals: Vec<String>,
    pub(super) values: BTreeMap<&'static str, String>,
    pub(super) flags: BTreeSet<&'static str>,
    pub(super) help: bool,
}

impl Given {
    pub(super) fn split(
        args: impl Iterator<Item = String>,
        usage: &CommandUsage,
    ) -> Result<Given, BoardCliError> {
        let mut given = Given {
            positionals: Vec::new(),
            values: BTreeMap::new(),
            flags: BTreeSet::new(),
            help: false,
        };
        let mut args = args.peekable();
        let mut options_ended = false;
        while let Some(arg) = args.next() {
            if options_ended || !arg.starts_with('-') || arg == "-" {
                given.positionals.push(arg);
                continue;
            }
            if arg == "--" {
                options_ended = true;
                continue;
            }
            if arg == "--help" || arg == "-h" {
                given.help = true;
                continue;
            }
            let (name, inline) = match arg.split_once('=') {
                Some((name, value)) => (name, Some(value.to_owned())),
                None => (arg.as_str(), None),
            };
            if let Some(&option) = usage.values.iter().find(|option| **option == name) {
                let value = match inline {
                    Some(value) => value,
                    None => args
                        .next()
                        .ok_or_else(|| usage_error(usage, format!("{option} needs a value")))?,
                };
                if given.values.insert(option, value).is_some() {
                    return Err(usage_error(usage, format!("{option} is given twice")));
                }
            } else if let Some(&flag) = usage.flags.iter().find(|flag| **flag == name) {
                if inline.is_some() {
                    return Err(usage_error(usage, format!("{flag} takes no value")));
                }
                if !given.flags.insert(flag) {
                    return Err(usage_error(usage, format!("{flag} is given twice")));
                }
            } else {
                return Err(usage_error(usage, format!("unknown option: {name}")));
            }
        }
        Ok(given)
    }

    /// The positionals, when there are between `min` and `max` of them.
    pub(super) fn positionals(
        &mut self,
        usage: &CommandUsage,
        min: usize,
        max: usize,
    ) -> Result<Vec<String>, BoardCliError> {
        let count = self.positionals.len();
        if count < min {
            return Err(usage_error(usage, "missing arguments".into()));
        }
        if count > max {
            return Err(usage_error(
                usage,
                format!("unexpected argument: {}", self.positionals[max]),
            ));
        }
        Ok(std::mem::take(&mut self.positionals))
    }

    /// Exactly `N` positionals.
    pub(super) fn exactly<const N: usize>(
        &mut self,
        usage: &CommandUsage,
    ) -> Result<[String; N], BoardCliError> {
        let positionals = self.positionals(usage, N, N)?;
        Ok(positionals
            .try_into()
            .expect("positionals checked to hold exactly N"))
    }

    /// The one of `options` that is given, or `None` when none is; giving two
    /// or more is a usage error naming those given.
    pub(super) fn at_most_one(
        &self,
        usage: &CommandUsage,
        options: &[&'static str],
    ) -> Result<Option<&'static str>, BoardCliError> {
        let given: Vec<&'static str> = options
            .iter()
            .copied()
            .filter(|option| self.values.contains_key(option) || self.flags.contains(option))
            .collect();
        match given.as_slice() {
            [] => Ok(None),
            [option] => Ok(Some(option)),
            [first @ .., last] => Err(usage_error(
                usage,
                format!("{} and {last} conflict", first.join(", ")),
            )),
        }
    }

    /// The value of `option`, or `Some(None)` when `flag` is given in its
    /// place, or `None` when neither is; giving both is a usage error. This is
    /// the form of a [`WireBoardOp`](delta_wire::board_api::WireBoardOp) field
    /// that may be missing or `null`.
    pub(super) fn value_or_flag(
        &mut self,
        usage: &CommandUsage,
        option: &'static str,
        flag: &'static str,
    ) -> Result<Option<Option<String>>, BoardCliError> {
        let given = self.at_most_one(usage, &[option, flag])?;
        Ok(given.map(|_| self.values.remove(option)))
    }

    /// The value of a required option.
    pub(super) fn required(
        &mut self,
        usage: &CommandUsage,
        option: &'static str,
    ) -> Result<String, BoardCliError> {
        self.values
            .remove(option)
            .ok_or_else(|| usage_error(usage, format!("{option} is required")))
    }
}
