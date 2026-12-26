//! The change between two texts as a unified diff, for agents that report an edit as the text
//! before and after (ACP).

/// Up to this many pairs of lines are compared; past it, the changed part counts as replaced.
const PAIRS: usize = 1_000_000;
/// Unchanged lines around the change.
const CONTEXT: usize = 3;

/// One hunk with the lines that differ; empty when none do.
pub fn unified(old: &str, new: &str) -> String {
    let (old, new): (Vec<&str>, Vec<&str>) = (old.lines().collect(), new.lines().collect());
    let same = |(a, b): &(&&str, &&str)| a == b;
    let start = old.iter().zip(&new).take_while(same).count();
    let end = old[start..]
        .iter()
        .rev()
        .zip(new[start..].iter().rev())
        .take_while(same)
        .count();
    let (gone, come) = (&old[start..old.len() - end], &new[start..new.len() - end]);
    if gone.is_empty() && come.is_empty() {
        return String::new();
    }
    let from = start.saturating_sub(CONTEXT);
    let after = &old[old.len() - end..][..end.min(CONTEXT)];
    let mut body: Vec<(char, &str)> = old[from..start].iter().map(|l| (' ', *l)).collect();
    body.extend(changes(gone, come));
    body.extend(after.iter().map(|l| (' ', *l)));
    let count = |skip: char| body.iter().filter(|(sign, _)| *sign != skip).count();
    // A side without lines starts at 0.
    let range = |n: usize| format!("{},{n}", if n == 0 { 0 } else { from + 1 });
    let mut out = format!("@@ -{} +{} @@\n", range(count('+')), range(count('-')));
    for (sign, line) in body {
        out.push(sign);
        out.push_str(line);
        out.push('\n');
    }
    out
}

/// The lines of both sides, the ones they share once (their longest common part).
fn changes<'a>(old: &[&'a str], new: &[&'a str]) -> Vec<(char, &'a str)> {
    let removed = old.iter().map(|l| ('-', *l));
    let added = new.iter().map(|l| ('+', *l));
    if old.len().saturating_mul(new.len()) > PAIRS {
        return removed.chain(added).collect();
    }
    // shared[i][j]: how many lines old[i..] and new[j..] share.
    let mut shared = vec![vec![0u32; new.len() + 1]; old.len() + 1];
    for i in (0..old.len()).rev() {
        for j in (0..new.len()).rev() {
            shared[i][j] = if old[i] == new[j] {
                shared[i + 1][j + 1] + 1
            } else {
                shared[i + 1][j].max(shared[i][j + 1])
            };
        }
    }
    let (mut i, mut j, mut out) = (0, 0, Vec::new());
    while i < old.len() || j < new.len() {
        if i < old.len() && j < new.len() && old[i] == new[j] {
            out.push((' ', old[i]));
            (i, j) = (i + 1, j + 1);
        } else if j == new.len() || (i < old.len() && shared[i + 1][j] >= shared[i][j + 1]) {
            out.push(('-', old[i]));
            i += 1;
        } else {
            out.push(('+', new[j]));
            j += 1;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_lines_that_differ_are_changes() {
        let old = "a\nb\nc\nd\ne\nf\ng\nh\n";
        let new = "a\nb\nc\nd\nE\nf\nnew\ng\nh\n";
        assert_eq!(
            unified(old, new),
            "@@ -2,7 +2,8 @@\n b\n c\n d\n-e\n+E\n f\n+new\n g\n h\n"
        );
        assert_eq!(unified(old, old), "");
    }

    #[test]
    fn a_new_and_an_emptied_file() {
        assert_eq!(unified("", "a\nb\n"), "@@ -0,0 +1,2 @@\n+a\n+b\n");
        assert_eq!(unified("a\n", ""), "@@ -1,1 +0,0 @@\n-a\n");
    }
}
