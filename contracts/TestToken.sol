// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// Test-only tokens. Never deployed to a public network.
contract TestToken {
    string public symbol = "TUSD";
    uint8 public decimals = 6;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    event Transfer(address indexed from, address indexed to, uint256 value);

    function mint(address to, uint256 v) external { balanceOf[to] += v; emit Transfer(address(0), to, v); }
    function approve(address s, uint256 v) external returns (bool) { allowance[msg.sender][s] = v; return true; }
    function transferFrom(address f, address t, uint256 v) external virtual returns (bool) {
        allowance[f][msg.sender] -= v; balanceOf[f] -= v; balanceOf[t] += v; emit Transfer(f, t, v); return true;
    }
}

/// Returns false instead of reverting.
contract FalseToken is TestToken {
    function transferFrom(address, address, uint256) external pure override returns (bool) { return false; }
}

/// Returns nothing, like USDT.
contract NoReturnToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    function mint(address to, uint256 v) external { balanceOf[to] += v; }
    function approve(address s, uint256 v) external { allowance[msg.sender][s] = v; }
    function transferFrom(address f, address t, uint256 v) external { allowance[f][msg.sender] -= v; balanceOf[f] -= v; balanceOf[t] += v; }
}

/// Refuses the native coin.
contract Rejecter { receive() external payable { revert(); } }
