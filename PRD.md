# My App

**Author:** your-name
**Updated:** 2026.02.21

## The Problem

Describe the problem you're solving and for whom. Focus on the problem, not the solution.

## Target Use Cases

- As a user, I want to [action] so I can [benefit].
- As a user, I want to [action] so I can [benefit].

## Proposed Solution

One or two sentences describing the proposed solution.

## Goals

- Goal 1
- Goal 2

## Out-of-Scope

- What you're NOT building in this iteration

## Requirements

### [P0] Initial setup
- [x] Set up project with chosen tech stack
- [x] Configure linting and formatting
- [x] Set up testing framework

### [P1] Core feature
- [x] Describe the first user-facing feature
- [x] Another requirement for this feature
- [x] Edge case to handle

### [P2] Secondary feature
- [x] Describe the second feature
- [x] Another requirement

### [P3] Save markdown files by domain/path
- [x] Add -o/--output flag to save files to directory organized by domain/path
- [x] URL-to-filepath mapping with proper edge case handling
- [x] Write error handling with continued processing

### [P4] Save images locally
- [x] Add --images flag to download images locally (requires --output)
- [x] Extract image URLs from article HTML and resolve relative/protocol-relative URLs
- [x] Download images to _images/{host}/{path} directory structure
- [x] Replace markdown image URLs with relative paths to local files
- [x] Handle query parameter collisions with MD5 hashing
- [x] Deduplicate images across multiple pages
- [x] Graceful error handling for failed downloads with continued processing
